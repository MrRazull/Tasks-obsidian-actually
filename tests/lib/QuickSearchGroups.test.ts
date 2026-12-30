import moment from 'moment';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { groupQuickSearchResults } from '../../src/lib/QuickSearchGroups';
import { QuickSearchTaskSearch } from '../../src/lib/QuickSearchTasks';
import { Status } from '../../src/Statuses/Status';
import { Priority } from '../../src/Task/Priority';
import { Task } from '../../src/Task/Task';
import { TaskLocation } from '../../src/Task/TaskLocation';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;
const make = (path: string) => new TaskBuilder().description('Copy').path(path);
const match = (task: Task) => ({ task, outsideWorkingScope: false });

afterEach(() => {
    GlobalQuery.getInstance().reset();
    resetSettings();
});

describe('Grouping the ordered result of quick search', () => {
    it('keeps the first result position and the order and identity of every source, including two lines in one note', () => {
        const first = make('B/Note.md').precedingHeader('First').build();
        const second = make('A/Note.md').precedingHeader('Second').build();
        const third = make('B/Note.md').lineNumber(7).build();
        const other = make('B/Note.md').lineNumber(2).description('Other').build();
        const results = [first, other, second, third].map(match);
        const { rows, groups } = groupQuickSearchResults(results);
        expect(rows).toEqual([first, other]);
        expect(groups.size).toBe(1);
        expect(groups.get(first)).toEqual([first, second, third]);
        expect(groups.get(first)![2]).toBe(third);
        expect(results.map(({ task }) => task)).toEqual([first, other, second, third]);
    });

    it('never folds over status, case, spacing, tags, dates, priority, identifiers or dependency metadata', () => {
        const a = make('A.md').build();
        const b = make('B.md').build();
        const variants = [
            make('C.md').description('copy').build(),
            make('D.md').tags(['#tag']).build(),
            make('E.md').priority(Priority.High).build(),
            make('F.md').status(Status.IN_PROGRESS).build(),
            make('G.md').dueDate('2026-12-30').build(),
            make('H.md').createdDate('2026-12-30').build(),
            make('I.md').id('abc').build(),
            make('J.md').blockLink(' ^ref').build(),
            make('K.md').dependsOn(['one']).build(),
            new Task({ ...b, originalMarkdown: b.originalMarkdown + '  ' }),
            new Task({ ...b, scheduledDate: moment('2026-12-31'), scheduledDateIsInferred: true }),
            new Task({ ...b, scheduledDate: moment('2027-01-01'), scheduledDateIsInferred: true }),
            new Task({ ...b, scheduledDate: moment('2027-01-01'), scheduledDateIsInferred: false }),
            new Task({ ...b, blockLink: ' ^different' }),
            new Task({ ...b, id: 'different' }),
            new Task({ ...b, status: Status.DONE }),
            new Task({ ...b, taskLocation: TaskLocation.fromUnknownPosition(b.file) }),
        ];
        const grouped = groupQuickSearchResults([a, b, ...variants].map(match));
        expect(grouped.rows).toHaveLength(variants.length + 1);
        expect(grouped.groups.size).toBe(1);
        expect(grouped.groups.get(a)).toEqual([a, b]);
    });

    it('cannot add filtered tasks or mix results on opposite sides of the global query', () => {
        const tasks = [
            make('Work/A.md').build(),
            make('Work/B.md').build(),
            make('Else/C.md').build(),
            make('Work/D.md').status(Status.DONE).build(),
        ];
        const search = new QuickSearchTaskSearch();
        GlobalQuery.getInstance().set('path includes Work/');
        updateSettings({ quickSearch: { fuzzyMatching: false, wholeIndex: false, includeCompleted: false } });
        const grouped = () => groupQuickSearchResults(search.search(tasks, 'cop').results);
        expect(grouped().rows).toHaveLength(1);
        expect([...grouped().groups.values()][0]).toHaveLength(2);
        updateSettings({ quickSearch: { wholeIndex: true } });
        expect(grouped().rows).toHaveLength(2);
        expect(grouped().rows).toContain(tasks[2]);
        updateSettings({ quickSearch: { includeCompleted: true, fuzzyMatching: true } });
        expect(grouped().rows).toHaveLength(3);
        expect(grouped().rows).toContain(tasks[3]);
        expect([...grouped().groups.values()][0]).toHaveLength(2);
    });
});

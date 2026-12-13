import moment from 'moment';
import { DebugSettings } from '../../src/Config/DebugSettings';
import { getSettings, updateSettings } from '../../src/Config/Settings';
import { Query } from '../../src/Query/Query';
import { sampleQuery } from '../../src/Query/QuerySample';
import { Sort } from '../../src/Query/Sort/Sort';
import { Status } from '../../src/Statuses/Status';
import { Priority } from '../../src/Task/Priority';
import type { Task } from '../../src/Task/Task';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

function fixture(n: number) {
    return Array.from({ length: n }, (_, i) =>
        new TaskBuilder()
            .path('Project/' + (i % 9) + '.md')
            .description('Item ' + ((i * 137) % n))
            .lineNumber(i)
            .tags(i % 3 === 0 ? ['#team', '#review'] : ['#team'])
            .priority(i % 4 === 0 ? Priority.High : Priority.Medium)
            .status(i % 7 === 0 ? Status.DONE : Status.TODO)
            .dueDate(i % 5 === 0 ? null : '2027-03-' + String(((i * 17) % 28) + 1).padStart(2, '0'))
            .build(),
    );
}

function compareFull(query: Query, tasks: Task[]) {
    expect(query.error).toBeUndefined();
    const result = query.applyQueryToTasks(tasks);
    expect(result.searchErrorMessage).toBeUndefined();
    const expected = [...new Set(result.groups.flatMap((group) => group.tasks))].slice(0, 3);
    const sample = sampleQuery(query, tasks);
    expect(sample.count).toBe(result.totalTasksCount);
    expect(sample.total).toBe(result.totalTasksCountBeforeLimit);
    expect(sample.examples).toHaveLength(expected.length);
    sample.examples.forEach((task, index) => expect(task).toBe(expected[index]));
}

describe('Query samples', () => {
    const tasks = fixture(601);

    it.each([
        '',
        'not done',
        'done\nlimit to 0',
        'due today',
        'has due date\nsort by due\nlimit to 2',
        'sort by description reverse\nlimit 1',
        'not done\npath includes Project/\ntags include #review\nsort by priority\nsort by due reverse',
        'sort by scheduled\nlimit 3',
        'sort by created reverse\nlimit 1000',
        'description includes unknown',
        'sort by description\nlimit 16',
    ])('matches full query without sorting the whole list for %s', (source) => {
        const query = new Query(source);
        const run = vi.spyOn(query, 'applyQueryToTasks');
        const sort = vi.spyOn(Sort, 'by');
        try {
            compareFull(query, Object.freeze(tasks.slice()) as Task[]);
            expect(run).toHaveBeenCalledOnce();
            expect(sort).toHaveBeenCalledOnce();
        } finally {
            sort.mockRestore();
        }
    });

    it('keeps ties stable, applies the limit before deduplicating, and does not change the input', () => {
        const tied = Array.from({ length: 6 }, (_, i) =>
            new TaskBuilder().path('one.md').description('Tie').lineNumber(i).build(),
        );
        const repeated = [tied[0], tied[1], tied[0], tied[2], ...Array<Task>(500).fill(tied[3])];
        for (const limit of [1, 2, 3, 4, 8]) compareFull(new Query('limit ' + limit), repeated);
        const withEarlier = Array.from({ length: 501 }, (_, i) => tasks[(i * 5) % 11]);
        for (const limit of [2, 3, 43, 59, 96, 150, 499])
            compareFull(new Query('sort by description\nlimit ' + limit), withEarlier);
    });

    it('uses the original order when sorting is disabled', () => {
        const previous = getSettings().debugSettings;
        try {
            updateSettings({ debugSettings: new DebugSettings(true) });
            compareFull(new Query('not done\nsort by description reverse\nlimit 2'), tasks);
            expect(sampleQuery(new Query('sort by description reverse'), tasks).examples).toEqual(tasks.slice(0, 3));
        } finally {
            updateSettings({ debugSettings: previous });
        }
    });

    it.each([
        'group by tags\nlimit groups 2',
        'view columns by priority',
        'limit groups 1',
        'sort by function task.description',
    ])('delegates %s once', (source) => {
        const query = new Query(source);
        const run = vi.spyOn(query, 'applyQueryToTasks');
        compareFull(query, tasks);
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('keeps small and empty lists on the existing path', () => {
        for (const rows of [[], tasks.slice(0, 499)]) {
            const query = new Query('not done');
            const run = vi.spyOn(query, 'applyQueryToTasks');
            compareFull(query, rows);
            expect(run).toHaveBeenCalledTimes(2);
        }
    });

    it('runs each filter at most once per match and shares the same SearchInfo', () => {
        const query = new Query('not done\nhas due date');
        const first = vi.spyOn(query.filters[0], 'filterFunction');
        const second = vi.spyOn(query.filters[1], 'filterFunction');
        sampleQuery(query, tasks);
        expect(first).toHaveBeenCalledTimes(tasks.length);
        expect(second).toHaveBeenCalledTimes(tasks.filter((task) => !task.isDone).length);
        const infos = new Set([...first.mock.calls, ...second.mock.calls].map(([, info]) => info));
        expect(infos.size).toBe(1);
    });

    it('does not retry a failing filter and preserves the normal error detail', () => {
        const query = new Query('not done');
        const filter = vi.fn(() => {
            throw new Error('test failure');
        });
        query.filters[0].filterFunction = filter;
        const expected = query.applyQueryToTasks(tasks).searchErrorMessage;
        filter.mockClear();
        expect(() => sampleQuery(query, tasks)).toThrow(expected);
        expect(filter).toHaveBeenCalledOnce();
        const invalid = new Query('invalid instruction');
        expect(() => sampleQuery(invalid, tasks)).toThrow(invalid.error);
    });

    it.runIf(process.env.TASKS_SAMPLE_BENCHMARK === '1')(
        'compares a large sorted preview with the normal query',
        () => {
            const rows = fixture(4000);
            const query = new Query('not done\nsort by description\nlimit 10');
            compareFull(query, rows);
            const full: number[] = [],
                bounded: number[] = [];
            for (let i = 0; i < 9; i++) {
                for (const useFull of [i % 2 === 0, i % 2 !== 0]) {
                    const start = performance.now();
                    const total = useFull
                        ? query.applyQueryToTasks(rows).totalTasksCountBeforeLimit
                        : sampleQuery(query, rows).total;
                    const elapsed = performance.now() - start;
                    if (i >= 2) (useFull ? full : bounded).push(elapsed);
                    expect(total).toBe(3428);
                }
            }
            const median = (values: number[]) => Number(values.sort((a, b) => a - b)[3].toFixed(2));
            console.log(
                'QUERY_SAMPLE_BENCH',
                JSON.stringify({ count: rows.length, fullMs: median(full), sampleMs: median(bounded) }),
            );
        },
        30000,
    );
});

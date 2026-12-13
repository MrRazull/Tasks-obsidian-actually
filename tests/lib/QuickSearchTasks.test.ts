import moment from 'moment';
import { QuickSearchTaskSearch, findTasksByDescription } from '../../src/lib/QuickSearchTasks';
import { Status } from '../../src/Statuses/Status';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { fromLines } from '../TestingTools/TestHelpers';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import type { PresetsMap } from '../../src/Query/Presets/Presets';
import { type QuickSearchSettings, resetSettings, updateSettings } from '../../src/Config/Settings';
import type { Task } from '../../src/Task/Task';

window.moment = moment;

const writeReleaseNotes = new TaskBuilder()
    .description('Write release notes')
    .path('Projects/Release.md')
    .lineNumber(12)
    .precedingHeader('Preparation')
    .build();

const reviewRELEASEChecklist = new TaskBuilder()
    .description('Review RELEASE checklist')
    .path('Projects/Review.md')
    .lineNumber(31)
    .precedingHeader('Quality')
    .build();

const releaseCompleted = new TaskBuilder()
    .description('Release completed')
    .status(Status.DONE)
    .path('Archive.md')
    .build();

const reviewADocument = new TaskBuilder()
    .description('Review a document')
    .tags(['#release'])
    .path('Projects/Review.md')
    .build();

// These are added in alphabetical order by description
const tasks: readonly Task[] = [releaseCompleted, reviewRELEASEChecklist, reviewADocument, writeReleaseNotes];

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-23'));
});

afterEach(() => {
    vi.useRealTimers();

    GlobalQuery.getInstance().reset();

    resetSettings();
});

function searchTasks(tasks: readonly Task[], query: string, quickSearch: Partial<QuickSearchSettings>): Task[] {
    updateSettings({
        quickSearch,
    });
    return findTasksByDescription(tasks, query);
}

describe('test data', () => {
    it('should keep the shared sample tasks alphabetical by description', () => {
        const descriptions = tasks.map((task) => task.description);
        expect(descriptions).toBeSorted();
    });
});

describe('search eligibility', () => {
    it('should return only incomplete tasks', () => {
        expect(searchTasks(tasks, 'release', { fuzzyMatching: false })).toEqual([
            reviewRELEASEChecklist,
            writeReleaseNotes,
        ]);
    });

    it('should include completed tasks when the search option is enabled', () => {
        expect(searchTasks(tasks, 'release', { fuzzyMatching: false, includeCompleted: true })).toEqual([
            releaseCompleted,
            reviewRELEASEChecklist,
            writeReleaseNotes,
        ]);
    });

    it('should not show results until the user enters a search query', () => {
        expect(searchTasks(tasks, '', { fuzzyMatching: false })).toHaveLength(0);
        expect(searchTasks(tasks, '   ', { fuzzyMatching: false })).toHaveLength(0);
    });
});

describe('description matching', () => {
    it('should match descriptions ignoring case', () => {
        expect(searchTasks(tasks, 'release', { fuzzyMatching: false })).toEqual([
            reviewRELEASEChecklist,
            writeReleaseNotes,
        ]);
    });

    it('should not match task tags', () => {
        expect(searchTasks(tasks, '#release', { fuzzyMatching: false })).toEqual([]);
    });

    it.each([
        ['fuzzy matching finds a non-contiguous match', true, 'tdo', true],
        ['fuzzy matching excludes a non-match', true, 'xyz', false],
        ['substring matching finds a contiguous match', false, 'todo', true],
        ['substring matching excludes a non-contiguous match', false, 'tdo', false],
    ])('%s', (_, fuzzyMatching: boolean, query: string, shouldMatch: boolean) => {
        const task = new TaskBuilder().description('Todo task').build();

        const result = searchTasks([task], query, { fuzzyMatching });

        expect(result).toEqual(shouldMatch ? [task] : []);
    });
});

describe('Global Query integration', () => {
    it('should apply Global Query filters to completed tasks', () => {
        const published = new TaskBuilder()
            .description('Publish release')
            .status(Status.DONE)
            .path('Projects/Release.md')
            .build();
        GlobalQuery.getInstance().set('path includes Projects');

        const matches = searchTasks([published, ...tasks], 'release', { fuzzyMatching: false, includeCompleted: true });
        expect(matches).toEqual([published, reviewRELEASEChecklist, writeReleaseNotes]);
    });

    type GlobalQueryTestCase = [
        testName: string,
        query: string,
        globalQuerySource: string,
        descriptions: string[],
        expectedFoundDescriptions: string[],
        presets: PresetsMap,
    ];

    it.each<GlobalQueryTestCase>([
        [
            'should honour single-instruction Global Query',
            'release',
            'description includes Write',
            ['Review RELEASE checklist', 'Write release notes'],
            ['Write release notes'],
            {},
        ],
        [
            'should ignore Global Query with invalid parse-time instruction',
            'release',
            'description includes Write\nUNKNOWN INSTRUCTION RENDERS GLOBAL QUERY INVALID',
            ['Review RELEASE checklist', 'Write release notes'],
            ['Review RELEASE checklist', 'Write release notes'],
            {},
        ],
        [
            'should ignore Global Query with invalid search-time instruction',
            'release',
            'filter by function task.wibble',
            ['Review RELEASE checklist', 'Write release notes'],
            ['Review RELEASE checklist', 'Write release notes'],
            {},
        ],
        [
            'should honour preset instructions in the Global Query',
            'release',
            'preset simple',
            ['Review RELEASE checklist', 'Write release notes'],
            ['Review RELEASE checklist'],
            { simple: 'description includes review' },
        ],
        [
            'should honour placeholder-style presets in the Global Query',
            'release',
            '{{preset.simple}}',
            ['Review RELEASE checklist', 'Write release notes'],
            ['Review RELEASE checklist'],
            { simple: 'description includes review' },
        ],
    ])(
        '%s',
        (
            _,
            query: string,
            globalQuerySource: string,
            descriptions: string[],
            expectedFoundDescriptions: string[],
            presets: PresetsMap,
        ) => {
            updateSettings({ presets });
            GlobalQuery.getInstance().set(globalQuerySource);

            const tasks = descriptions.map((description) => new TaskBuilder().description(description).build());

            const foundDescriptions = searchTasks(tasks, query, { fuzzyMatching: false }).map(
                (task) => task.description,
            );
            expect(foundDescriptions).toEqual(expectedFoundDescriptions);
        },
    );
});

describe('working-scope and whole-index search', () => {
    const inWorkingSet = new TaskBuilder().description('Review release notes').path('Projects/Release.md').build();
    const outsideWorkingSet = new TaskBuilder()
        .description('Review release archive')
        .path('Archive/Release.md')
        .build();

    it('uses Global Query by default and labels out-of-scope results in whole-index mode', () => {
        const searcher = new QuickSearchTaskSearch();
        GlobalQuery.getInstance().set('path includes Projects');

        const workingResults = searcher.search([inWorkingSet, outsideWorkingSet], 'release');
        expect(workingResults.results.map((result) => result.task)).toEqual([inWorkingSet]);
        expect(workingResults.results[0].outsideWorkingScope).toBe(false);

        updateSettings({ quickSearch: { wholeIndex: true } });
        const wholeIndexResults = searcher.search([inWorkingSet, outsideWorkingSet], 'release');
        expect(wholeIndexResults.results.map((result) => result.task)).toEqual([inWorkingSet, outsideWorkingSet]);
        expect(wholeIndexResults.results.map((result) => result.outsideWorkingScope)).toEqual([false, true]);
    });

    it('shows the existing fallback clearly when Global Query is invalid', () => {
        GlobalQuery.getInstance().set('INVALID QUERY INSTRUCTION');
        updateSettings({ quickSearch: { fuzzyMatching: false } });

        const result = new QuickSearchTaskSearch().search([inWorkingSet, outsideWorkingSet], 'release');

        expect(new Set(result.results.map((match) => match.task))).toEqual(new Set([inWorkingSet, outsideWorkingSet]));
        expect(result.results.some((match) => match.outsideWorkingScope)).toBe(false);
        expect(result.globalQueryError).toContain('Problem');
    });

    it.each([false, true])('honours completion visibility in wholeIndex=%s mode', (wholeIndex) => {
        const completedInWorkingScope = new TaskBuilder()
            .description('Review release completed')
            .path('Projects/Completed.md')
            .status(Status.DONE)
            .build();
        const completedOutsideWorkingScope = new TaskBuilder()
            .description('Review release archive')
            .path('Archive/Release.md')
            .status(Status.DONE)
            .build();
        const tasks = [inWorkingSet, outsideWorkingSet, completedInWorkingScope, completedOutsideWorkingScope];
        const searcher = new QuickSearchTaskSearch();
        GlobalQuery.getInstance().set('path includes Projects');
        updateSettings({ quickSearch: { fuzzyMatching: false, wholeIndex, includeCompleted: false } });

        const incompleteResults = searcher.search(tasks, 'release');
        expect(incompleteResults.results.map((item) => item.task)).not.toContain(completedInWorkingScope);
        expect(incompleteResults.results.map((item) => item.task)).not.toContain(completedOutsideWorkingScope);
        updateSettings({ quickSearch: { includeCompleted: true } });
        const completedVisible = searcher.search(tasks, 'release');
        expect(completedVisible.results.map((item) => item.task)).toContain(completedInWorkingScope);
        expect(completedVisible.results.map((item) => item.task).includes(completedOutsideWorkingScope)).toBe(
            wholeIndex,
        );
        const completedOutsideWorkingScopeResult = completedVisible.results.find(
            (item) => item.task === completedOutsideWorkingScope,
        );
        expect(completedOutsideWorkingScopeResult !== undefined).toBe(wholeIndex);
        if (completedOutsideWorkingScopeResult !== undefined) {
            expect(completedOutsideWorkingScopeResult.outsideWorkingScope).toBe(true);
        }
    });

    it('returns the same results when incremental candidates are reused', () => {
        const searcher = new QuickSearchTaskSearch();
        const sequence = ['r', 're', 'rel', 'rele', 'relea', 'release'];

        for (const query of sequence) {
            expect(searcher.search(tasks, query).results.map((result) => result.task)).toEqual(
                findTasksByDescription(tasks, query),
            );
        }
    });

    it('uses exact lower-case prefixes without trimming for substring candidate reuse', () => {
        const taskWithSpace = new TaskBuilder().description('release plan').build();
        const taskWithoutSpace = new TaskBuilder().description('released item').build();
        const candidateTasks = [taskWithSpace, taskWithoutSpace];
        const searcher = new QuickSearchTaskSearch();
        updateSettings({ quickSearch: { fuzzyMatching: false } });

        expect(new Set(searcher.search(candidateTasks, 'Release ').results.map(({ task }) => task))).toEqual(
            new Set([taskWithSpace]),
        );
        expect(new Set(searcher.search(candidateTasks, 'Release').results.map(({ task }) => task))).toEqual(
            new Set([taskWithSpace, taskWithoutSpace]),
        );
    });

    it('drops candidate cache state while fuzzy matching is enabled', () => {
        const searcher = new QuickSearchTaskSearch();
        updateSettings({ quickSearch: { fuzzyMatching: false } });
        searcher.search(tasks, 're');
        expect(Reflect.get(searcher, 'previousTasks')).toBe(tasks);

        updateSettings({ quickSearch: { fuzzyMatching: true } });
        searcher.search(tasks, 'rel');

        expect(Reflect.get(searcher, 'previousTasks')).toBeUndefined();
        expect(Reflect.get(searcher, 'previousQuery')).toBe('');
        expect(Reflect.get(searcher, 'previousMatches')).toEqual([]);
    });
});

describe('sorting matched tasks', () => {
    it('should rank fuzzy matches by score', () => {
        const closeMatch = new TaskBuilder().description('Todo task').build();
        const distantMatch = new TaskBuilder().description('Take documents out').build();

        const results = searchTasks([distantMatch, closeMatch], 'tdo', { fuzzyMatching: true });

        expect(results).toEqual([closeMatch, distantMatch]);
    });

    it('should use the normal Tasks order when matches compare equally', () => {
        const first = new TaskBuilder().description('A todo').build();
        const second = new TaskBuilder().description('B todo').build();

        const results = searchTasks([second, first], 'todo', { fuzzyMatching: false });

        expect(results).toEqual([first, second]);
    });

    it.each([
        [
            // Force line break
            'should preserve original order, if already sorted',
            'aaa',
            ['Aaaa', 'Zaaa'],
            ['Aaaa', 'Zaaa'],
        ],
        [
            // Force line break
            'should sort alphabetically',
            'aaa',
            ['Zaaa', 'Aaaa'],
            ['Aaaa', 'Zaaa'],
        ],
        [
            // Force line break
            'should sort leading numbers in ascending order',
            'x',
            ['9 x', '11 x'],
            ['9 x', '11 x'],
        ],
        [
            // Force line break
            'should sort trailing numbers in ascending order',
            'x',
            ['x 9', 'x 11'],
            ['x 9', 'x 11'],
        ],
        [
            // Force line break
            'should ignore markdown formatting',
            'z',
            ['**Bz**', 'Az'],
            ['Az', '**Bz**'],
        ],
    ])('%s', (_, query: string, descriptions: string[], expectedFoundDescriptions: string[]) => {
        const tasks = descriptions.map((description) => new TaskBuilder().description(description).build());

        const foundDescriptions = searchTasks(tasks, query, { fuzzyMatching: false }).map((task) => task.description);
        expect(foundDescriptions).toEqual(expectedFoundDescriptions);
    });

    describe('handling identical descriptions', () => {
        function expectSortsInExpectedOrder(
            lines: string[],
            expectedOrder: string[],
            propertyGetter: (task: Task) => string,
        ): void {
            const tasks = fromLines({ lines });
            expectSortsTasksInExpectedOrder(tasks, expectedOrder, propertyGetter);
        }

        function expectSortsTasksInExpectedOrder(
            tasks: readonly Task[],
            expectedOrder: string[],
            propertyGetter: (task: Task) => string,
        ): void {
            // Ensure we have enough tasks to make the test meaningful:
            expect(tasks.length).toBeGreaterThanOrEqual(2);

            // Ensure that all task.description values are identical, so we are definitely testing
            // the effect of other properties on the sort order:
            expect(new Set(tasks.map((task) => task.description)).size).toBe(1);

            const query = tasks[0].description;

            const result = searchTasks(tasks, query, { fuzzyMatching: false });
            expect(result.map(propertyGetter)).toEqual(expectedOrder);

            // Repeat the sort, with the tasks initially in reverse order
            const reversedTasks = [...tasks].reverse();
            const reversedResult = searchTasks(reversedTasks, query, { fuzzyMatching: false });
            expect(reversedResult.map(propertyGetter)).toEqual(expectedOrder);
        }

        it('should sort IN_PROGRESS before TODO', () => {
            expectSortsInExpectedOrder(
                ['- [ ] same description', '- [/] same description'],
                ['- [/] same description', '- [ ] same description'],
                (task: Task) => task.originalMarkdown,
            );
        });

        it('should sort earlier due date first', () => {
            expectSortsInExpectedOrder(
                ['- [ ] same description 📅 2026-03-27', '- [ ] same description 📅 2026-01-07'],
                ['- [ ] same description 📅 2026-01-07', '- [ ] same description 📅 2026-03-27'],
                (task: Task) => task.originalMarkdown,
            );
        });

        it('should sort higher priority first', () => {
            expectSortsInExpectedOrder(
                ['- [ ] same description ⏫', '- [ ] same description 🔺'],
                ['- [ ] same description 🔺', '- [ ] same description ⏫'],
                (task: Task) => task.originalMarkdown,
            );
        });

        it('should sort by path', () => {
            const paths = ['x/y/z.md', 'a/b/c.md'];
            const tasks = paths.map((path) => new TaskBuilder().path(path).build());

            const expectedOrder = ['a/b/c.md', 'x/y/z.md'];

            expectSortsTasksInExpectedOrder(tasks, expectedOrder, (task: Task) => task.path);
        });
    });
});

describe('Quick search display text', () => {
    it.each([
        ['  Подготовить план  ', 'Подготовить план'],
        ['   ', ''],
        ['', ''],
        ['#задача План #sprint/3 #计划', 'План'],
        ['Связь#1 и #отдел/дизайн', 'Связь#1 и'],
        ['#123 Done #release', 'Done'],
    ])('removes only actual tags from %s', (text, expected) => {
        const task = new TaskBuilder().description(text).build();
        expect(task.descriptionWithoutTags).toBe(expected);
    });
});

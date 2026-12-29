import moment from 'moment';
import { GlobalFilter } from '../../src/Config/GlobalFilter';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings } from '../../src/Config/Settings';
import { Query } from '../../src/Query/Query';
import { sampleVisualQuery, visualContext } from '../../src/ui/TaskQueryVisualPreview';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { createTestTasksFile } from '../TestingTools/TasksFileHelpers';

window.moment = moment;

function fileWithProperties(properties: Record<string, unknown>) {
    const file = createTestTasksFile('Project/Query.md');
    const hasProperty = (name: string) => Object.prototype.hasOwnProperty.call(properties, name);
    vi.spyOn(file, 'hasProperty').mockImplementation(hasProperty);
    vi.spyOn(file, 'property').mockImplementation((name) => (hasProperty(name) ? properties[name] : null));
    return file;
}

afterEach(() => {
    vi.restoreAllMocks();
    GlobalFilter.getInstance().reset();
    GlobalQuery.getInstance().reset();
    resetSettings();
});

describe('visual query preview', () => {
    it('uses the real result after sorting and limits for distinct titles, including large collections', () => {
        const tasks = Array.from({ length: 510 }, (_, i) =>
            new TaskBuilder()
                .path('Daily/' + i + '.md')
                .description(i === 0 ? 'Z' : i === 1 ? 'B' : 'A')
                .build(),
        );
        const source = 'sort by description\nlimit 509';
        const sample = sampleVisualQuery(tasks, source, undefined, 'distinct-titles');
        expect(sample).toMatchObject({ mode: 'exact', count: 509, total: 510 });
        if (sample.mode !== 'exact') throw new Error('Expected an exact sample');
        expect(sample.examples.map((task) => task.description)).toEqual(['A', 'B']);
        expect(sampleVisualQuery(tasks, 'limit 1', undefined, 'distinct-titles')).toMatchObject({
            mode: 'exact',
            count: 1,
            total: 510,
        });
    });

    it('retains the safety check for manually written instructions even when requesting different titles', () => {
        const spy = vi.spyOn(Query.prototype, 'applyQueryToTasks');
        const result = sampleVisualQuery([], 'filter by function task => true', undefined, 'distinct-titles');
        expect(result.mode).toBe('unavailable');
        expect(spy).not.toHaveBeenCalled();
    });

    it('uses the note defaults and global query and reports their context', () => {
        const file = fileWithProperties({
            TQ_show_tags: true,
            TQ_extra_instructions: 'description includes note',
        });
        GlobalQuery.getInstance().set('path includes Project');
        GlobalFilter.getInstance().set('#project');
        const both = new TaskBuilder().description('note and block').path('Project/Both.md').build();
        const wrongPath = new TaskBuilder().description('note and block').path('Archive/Other.md').build();
        const wrongNote = new TaskBuilder().description('block only').path('Project/Block.md').build();

        expect(visualContext('description includes block', file)).toEqual({
            path: 'Project/Query.md',
            noteSource: 'show tags\ndescription includes note',
            globalSource: 'path includes Project',
            globalFilter: '#project',
            ignoresGlobal: false,
        });
        expect(sampleVisualQuery([both, wrongPath, wrongNote], 'description includes block', file)).toMatchObject({
            mode: 'exact',
            count: 1,
            total: 1,
            examples: [both],
        });
    });

    it('reports the global filter without applying it to the supplied task index again', () => {
        GlobalFilter.getInstance().set('#indexed');
        const indexed = new TaskBuilder().description('already in index').build();

        expect(visualContext('', undefined).globalFilter).toBe('#indexed');
        expect(sampleVisualQuery([indexed], '')).toMatchObject({
            mode: 'exact',
            count: 1,
            total: 1,
            examples: [indexed],
        });
    });

    it('only treats an exact standalone ignore instruction as active', () => {
        GlobalQuery.getInstance().set('filter by function task => true');
        for (const source of [
            'ignore global query extra',
            '# ignore global query',
            'description includes ignore global query',
            'ignore global ' + String.fromCharCode(92) + '\nquery',
            'ignore   global query',
        ]) {
            expect(visualContext(source).ignoresGlobal).toBe(false);
        }

        expect(visualContext('ignore global query').ignoresGlobal).toBe(true);
        expect(sampleVisualQuery([], 'ignore global query').mode).toBe('exact');

        const noteWithIgnore = fileWithProperties({ TQ_extra_instructions: 'ignore global query' });
        expect(visualContext('', noteWithIgnore).ignoresGlobal).toBe(true);
    });

    it('returns exact counts and examples for simple list queries with a limit', () => {
        const tasks = Array.from({ length: 3 }, (_, index) =>
            new TaskBuilder()
                .description('Item ' + index)
                .path('Project/' + index + '.md')
                .build(),
        );

        expect(sampleVisualQuery(tasks, 'description includes Item\nlimit to 2')).toMatchObject({
            mode: 'exact',
            count: 2,
            total: 3,
            examples: tasks.slice(0, 2),
        });
    });

    it('uses filter-only mode for large grouped queries and computes full layout only on request', () => {
        const tasks = Array.from({ length: 500 }, (_, index) =>
            new TaskBuilder()
                .description('Item ' + index)
                .path('Project/' + (index % 250) + '/Task.md')
                .build(),
        );
        const source = 'group by folder\nlimit groups 1';

        const filterOnly = sampleVisualQuery(tasks, source);
        expect(filterOnly).toMatchObject({
            mode: 'filter-only',
            count: 500,
            total: 500,
        });
        if (filterOnly.mode !== 'filter-only') throw new Error('Expected filter-only preview.');
        expect(filterOnly.examples).toHaveLength(3);
        expect(sampleVisualQuery(tasks, source, undefined, true)).toMatchObject({
            mode: 'exact',
            count: 250,
            total: 500,
            examples: expect.any(Array),
        });
    });

    it('defers dependency queries unless the full calculation is explicitly requested', () => {
        const blocker = new TaskBuilder().id('blocker').description('Blocker').build();
        const blocked = new TaskBuilder().dependsOn(['blocker']).description('Blocked').build();
        const source = '(is blocked) AND (not done)';

        expect(sampleVisualQuery([blocker, blocked], source).mode).toBe('deferred');
        expect(sampleVisualQuery([blocker, blocked], source, undefined, true)).toMatchObject({
            mode: 'exact',
            count: 1,
            total: 1,
            examples: [blocked],
        });
    });

    it('refuses to preview dynamic instructions before they reach the Tasks parser', () => {
        for (const full of [false, true]) {
            expect(sampleVisualQuery([], 'filter by function task => true', undefined, full)).toMatchObject({
                mode: 'unavailable',
            });
        }
    });

    it('propagates evaluation failures so the builder cannot save a failed preview', () => {
        const task = new TaskBuilder().build();
        const failingTask = new Proxy(task, {
            get(target, property, receiver) {
                if (property === 'isDone') throw new Error('test evaluation failure');
                return Reflect.get(target, property, receiver);
            },
        });

        expect(() => sampleVisualQuery([failingTask], 'not done')).toThrow('test evaluation failure');
    });

    it('propagates query parser errors instead of marking the block previewable', () => {
        vi.spyOn(Query.prototype, 'error', 'get').mockReturnValue('test query parse failure');

        expect(() => sampleVisualQuery([], '')).toThrow('test query parse failure');
    });
});

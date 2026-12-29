import moment from 'moment';
import { resetSettings } from '../../src/Config/Settings';
import { Query } from '../../src/Query/Query';
import { Status } from '../../src/Statuses/Status';
import { Priority } from '../../src/Task/Priority';
import { describeVisualConditions } from '../../src/ui/TaskQueryVisualDescription';
import {
    type VisualNode,
    createVisualRule,
    isVisualInstruction,
    readVisualQuery,
    validateVisualConditions,
    visualFields,
} from '../../src/ui/TaskQueryVisualModel';
import { emptyFields } from '../../src/ui/TaskQueryBuilderModel';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

afterEach(() => resetSettings());

function matches(source: string, tasks: ReturnType<TaskBuilder['build']>[]) {
    const query = new Query(source);
    expect(query.error).toBeUndefined();
    return query
        .applyQueryToTasks(tasks)
        .groups.flatMap((group) => group.tasks.map((task) => task.descriptionWithoutTags.trim()));
}

describe('visual query model', () => {
    it('matches exactly today and six more days, advancing the same saved query across New Year', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(2026, 11, 30, 23, 55));
            const model = readVisualQuery('not done\n# Keep this line\nhide edit button');
            const source = model.write({ ...model.values, due: 'due today ... in 6 days' }, []);
            expect(source).toBe('not done\n# Keep this line\nhide edit button\ndue today ... in 6 days');
            const reopened = readVisualQuery(source);
            expect(reopened.values.due).toBe('due today ... in 6 days');
            expect(reopened.conditions).toEqual([]);
            expect(reopened.write(reopened.values, reopened.conditions)).toBe(source);
            const tasks = [
                new TaskBuilder().description('Overdue').dueDate('2026-12-29').build(),
                new TaskBuilder().description('First').dueDate('2026-12-30').build(),
                new TaskBuilder().description('Last').dueDate('2027-01-05').build(),
                new TaskBuilder().description('Later').dueDate('2027-01-06').build(),
                new TaskBuilder().description('No due date').build(),
                new TaskBuilder().description('Closed').dueDate('2027-01-01').status(Status.DONE).build(),
                new TaskBuilder().description('Cancelled').dueDate('2027-01-01').status(Status.CANCELLED).build(),
            ];
            expect(matches(source, tasks).sort()).toEqual(['First', 'Last']);
            vi.setSystemTime(new Date(2026, 11, 31, 0, 5));
            expect(matches(source, tasks).sort()).toEqual(['Last', 'Later']);
        } finally {
            vi.useRealTimers();
        }
    });

    it('round-trips an OR group with undated tasks and a rolling week, keeping the global due field empty', () => {
        vi.useFakeTimers();
        try {
            vi.setSystemTime(new Date(2028, 1, 25, 12));
            const model = readVisualQuery('not done');
            const group: VisualNode = {
                kind: 'group',
                mode: 'any',
                children: [
                    { ...createVisualRule('due'), operator: 'next-seven-days' },
                    { ...createVisualRule('due'), operator: 'no-date' },
                ],
            };
            const source = model.write(model.values, [group]);
            expect(source).toBe('not done\n((due today ... in 6 days) OR (no due date))');
            const reopened = readVisualQuery(source);
            expect(reopened.values.due).toBe('');
            expect(reopened.conditions).toMatchObject([group]);
            expect(reopened.write(reopened.values, reopened.conditions)).toBe(source);
            const summary = describeVisualConditions(reopened.conditions).include;
            expect(summary).toContain('25 февраля 2028');
            expect(summary).toContain('2 марта 2028');
            expect(summary).toContain('или');
            const tasks = [
                new TaskBuilder().description('Overdue').dueDate('2028-02-24').build(),
                new TaskBuilder().description('Leap day').dueDate('2028-02-29').build(),
                new TaskBuilder().description('End').dueDate('2028-03-02').build(),
                new TaskBuilder().description('Later').dueDate('2028-03-03').build(),
                new TaskBuilder().description('Undated').build(),
            ];
            expect(matches(source, tasks).sort()).toEqual(['End', 'Leap day', 'Undated']);
            expect(isVisualInstruction('due today ... in 6 days {{query.file.path}}')).toBe(false);
            expect(isVisualInstruction('due today ... in 6 days OR (not done)')).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('describes a local negative branch without turning it into a global exclusion', () => {
        const tag = (value: string): VisualNode => ({ ...createVisualRule('tag'), operator: 'exact', value });
        const summary = describeVisualConditions([
            {
                kind: 'group',
                mode: 'any',
                children: [tag('#встреча'), { kind: 'group', mode: 'none', children: [tag('#архив'), tag('#пауза')] }],
            },
            { kind: 'group', mode: 'none', children: [tag('#ожидание')] },
        ]);
        expect(summary).toEqual({
            include: '(тег #встреча или ни одно из (тег #архив или тег #пауза))',
            exclude: 'тег #ожидание',
        });
    });

    it('keeps weeks relative inside groups when saved, reopened and evaluated a week later', () => {
        vi.useFakeTimers();
        try {
            const model = readVisualQuery('not done');
            const group: VisualNode = {
                kind: 'group',
                mode: 'any',
                children: [
                    { ...createVisualRule('due'), operator: 'this-week' },
                    { ...createVisualRule('priority'), value: 'high' },
                ],
            };
            const source = model.write(model.values, [group]);
            expect(source).toContain('due this week');
            expect(readVisualQuery(source).conditions[0]).toMatchObject(group);
            const tasks = [
                new TaskBuilder().description('This week').dueDate('2026-12-13').build(),
                new TaskBuilder().description('Next week').dueDate('2026-12-14').build(),
                new TaskBuilder().description('High priority').priority(Priority.High).build(),
            ];
            vi.setSystemTime(new Date(2026, 11, 10, 12));
            expect(matches(source, tasks).sort()).toEqual(['High priority', 'This week']);
            vi.setSystemTime(new Date(2026, 11, 17, 12));
            expect(matches(source, tasks).sort()).toEqual(['High priority', 'Next week']);
        } finally {
            vi.useRealTimers();
        }
    });

    it('exposes typed date, exact-tag, and priority rules and validates incomplete input', () => {
        expect(visualFields.due.operators.map(({ id }) => id)).toContain('between');
        expect(visualFields.tag.operators.map(({ id }) => id)).toContain('exact');
        expect(visualFields.priority.operators.map(({ id }) => id)).toContain('above');
        expect(createVisualRule('due')).toMatchObject({
            kind: 'rule',
            field: 'due',
            operator: 'on',
            value: '',
            end: '',
        });
        expect(validateVisualConditions([createVisualRule('due')])).toBeTruthy();
        expect(
            validateVisualConditions([
                { kind: 'rule', field: 'priority', operator: 'above', value: 'medium', end: '' },
            ]),
        ).toBe('');
        expect(
            validateVisualConditions([
                { kind: 'rule', field: 'due', operator: 'between', value: '2026-12-21', end: '2026-12-20' },
            ]),
        ).toContain('Начальная дата');
    });

    it('round trips a fixed date range, an exact tag, and a priority lower bound through Tasks DSL', () => {
        const conditions: VisualNode[] = [
            { kind: 'rule', field: 'due', operator: 'between', value: '2026-12-13', end: '2026-12-20' },
            { kind: 'rule', field: 'tag', operator: 'exact', value: '#срочно', end: '' },
            { kind: 'rule', field: 'priority', operator: 'above', value: 'medium', end: '' },
        ];
        const source = readVisualQuery('').write(emptyFields, conditions);
        expect(source).toContain('due on or after 2026-12-13');
        expect(source).toContain('due on or before 2026-12-20');
        expect(source).toContain('tags regex matches /^#срочно$/i');
        expect(source).toContain('priority above medium');
        expect(source.split('\n').filter((line) => !isVisualInstruction(line))).toEqual([]);

        const imported = readVisualQuery(source);
        expect(imported.conditions).toMatchObject(conditions);
        expect(imported.write(imported.values, imported.conditions)).toBe(source);

        const tasks = [
            new TaskBuilder()
                .description('Exact')
                .tags(['#срочно'])
                .priority(Priority.High)
                .dueDate('2026-12-18')
                .build(),
            new TaskBuilder()
                .description('Child tag')
                .tags(['#срочно/поставка'])
                .priority(Priority.Highest)
                .dueDate('2026-12-19')
                .build(),
            new TaskBuilder()
                .description('Similar tag')
                .tags(['#срочность'])
                .priority(Priority.High)
                .dueDate('2026-12-19')
                .build(),
            new TaskBuilder()
                .description('Low priority')
                .tags(['#срочно'])
                .priority(Priority.Medium)
                .dueDate('2026-12-19')
                .build(),
            new TaskBuilder()
                .description('Outside range')
                .tags(['#срочно'])
                .priority(Priority.High)
                .dueDate('2026-12-21')
                .build(),
        ];
        expect(matches(source, tasks)).toEqual(['Exact']);
    });

    it('interprets none as excluding any matching child and preserves nested boolean meaning', () => {
        const conditions: VisualNode[] = [
            {
                kind: 'group',
                mode: 'none',
                children: [
                    { kind: 'rule', field: 'description', operator: 'includes', value: 'blocked', end: '' },
                    { kind: 'rule', field: 'tag', operator: 'exact', value: '#архив', end: '' },
                ],
            },
        ];
        const source = readVisualQuery('').write(emptyFields, conditions);
        expect(source).toContain('NOT (');
        expect(source).toContain(' OR ');
        expect(isVisualInstruction(source)).toBe(true);
        const tasks = [
            new TaskBuilder().description('Ready').build(),
            new TaskBuilder().description('Blocked').build(),
            new TaskBuilder().description('Archived').tags(['#архив']).build(),
            new TaskBuilder().description('Blocked and archived').tags(['#архив']).build(),
        ];
        expect(matches(source, tasks)).toEqual(['Ready']);
    });

    it('round trips nested all, any, and none groups with date ranges', () => {
        const conditions: VisualNode[] = [
            {
                kind: 'group',
                mode: 'any',
                children: [
                    {
                        kind: 'group',
                        mode: 'all',
                        children: [
                            { kind: 'rule', field: 'due', operator: 'between', value: '2026-12-13', end: '2026-12-20' },
                            { kind: 'rule', field: 'priority', operator: 'above', value: 'medium', end: '' },
                        ],
                    },
                    {
                        kind: 'group',
                        mode: 'none',
                        children: [{ kind: 'rule', field: 'tag', operator: 'exact', value: '#urgent', end: '' }],
                    },
                ],
            },
        ];
        const source = readVisualQuery('').write(emptyFields, conditions);
        expect(isVisualInstruction(source)).toBe(true);
        expect(new Query(source).error).toBeUndefined();
        expect(readVisualQuery(source).conditions).toMatchObject(conditions);
        const tasks = [
            new TaskBuilder()
                .description('Date and priority')
                .tags(['#urgent'])
                .priority(Priority.High)
                .dueDate('2026-12-18')
                .build(),
            new TaskBuilder().description('No urgent tag').priority(Priority.Low).dueDate('2026-12-25').build(),
            new TaskBuilder()
                .description('Low urgent in range')
                .tags(['#urgent'])
                .priority(Priority.Low)
                .dueDate('2026-12-18')
                .build(),
            new TaskBuilder()
                .description('Urgent outside range')
                .tags(['#urgent'])
                .priority(Priority.High)
                .dueDate('2026-12-25')
                .build(),
        ];
        expect(matches(source, tasks).sort()).toEqual(['Date and priority', 'No urgent tag'].sort());
    });

    it('matches exact folders with their trailing slash and accepts nested folders', () => {
        const tasks = [
            new TaskBuilder().description('Root folder').path('Work/Task.md').build(),
            new TaskBuilder().description('Child folder').path('Work/Sub/Task.md').build(),
            new TaskBuilder().description('Other folder').path('Archive/Task.md').build(),
        ];
        const exact = readVisualQuery('').write(emptyFields, [
            { kind: 'rule', field: 'folder', operator: 'is', value: 'Work/', end: '' },
        ]);
        const descendants = readVisualQuery('').write(emptyFields, [
            { kind: 'rule', field: 'folder', operator: 'contains-children', value: 'Work/', end: '' },
        ]);
        expect(exact).toContain('folder regex matches /^Work\\/$/i');
        expect(matches(exact, tasks)).toEqual(['Root folder']);
        expect(matches(descendants, tasks).sort()).toEqual(['Root folder', 'Child folder'].sort());
        expect(isVisualInstruction(exact)).toBe(true);
        expect(isVisualInstruction(descendants)).toBe(true);
    });

    it('escapes user text that could alter a Boolean query or Markdown fence', () => {
        const value = 'A ) OR (filter by function true) {{query.file.path}} ``` "';
        const source = readVisualQuery('').write(emptyFields, [
            { kind: 'rule', field: 'description', operator: 'includes', value, end: '' },
        ]);
        expect(source).not.toContain('{{');
        expect(source).not.toContain('```');
        expect(isVisualInstruction(source)).toBe(true);
        expect(readVisualQuery(source).conditions[0]).toMatchObject({ kind: 'rule', field: 'description', value });
        expect(new Query(source).error).toBeUndefined();
    });

    it('wraps long Boolean expressions with Tasks continuations and reads them back', () => {
        const conditions: VisualNode[] = [
            {
                kind: 'group',
                mode: 'any',
                children: Array.from({ length: 24 }, (_, index) => ({
                    kind: 'rule' as const,
                    field: 'description',
                    operator: 'includes',
                    value: `Condition ${index} with a long label`,
                    end: '',
                })),
            },
        ];
        const source = readVisualQuery('').write(emptyFields, conditions);
        expect(source).toContain('\\\n  ');
        expect(isVisualInstruction(source)).toBe(true);
        expect(new Query(source).error).toBeUndefined();
        expect(readVisualQuery(source).conditions).toHaveLength(1);
    });

    it('preserves unsupported lines, comments, and continuation layout when a rule is removed and another is added', () => {
        const source = [
            '  # keep before',
            '(priority is high)',
            'custom manual instruction',
            '# keep between rules',
            '(scheduled on 2026-12-19)',
            'custom continuation \\',
            '  tail remains untouched',
            '# keep after',
        ].join('\r\n');
        const model = readVisualQuery(source);
        expect(model.conditions).toHaveLength(2);
        expect(model.custom).toBeGreaterThan(0);

        const updated = model.write(model.values, [
            model.conditions[1],
            { kind: 'rule', field: 'description', operator: 'includes', value: 'new condition', end: '' },
        ]);
        expect(updated).not.toContain('(priority is high)');
        expect(updated).toContain('custom manual instruction\r\n# keep between rules\r\n(scheduled on 2026-12-19)');
        expect(updated).toContain('(scheduled on 2026-12-19)\r\n(description regex matches /new condition/i)');
        expect(updated).toContain('custom continuation \\\r\n  tail remains untouched');
        expect(updated).toContain('# keep after');
    });
});

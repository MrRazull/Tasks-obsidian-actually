import moment from 'moment';
import { GlobalFilter } from '../../src/Config/GlobalFilter';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings } from '../../src/Config/Settings';
import { Query } from '../../src/Query/Query';
import { Priority } from '../../src/Task/Priority';
import { Status } from '../../src/Statuses/Status';
import { StatusType } from '../../src/Statuses/StatusConfiguration';
import { TasksFile } from '../../src/Scripting/TasksFile';
import type TasksPlugin from '../../src/main';
import { TaskQueryBuilderModal } from '../../src/ui/TaskQueryBuilderModal';
import { TaskQueryVisualEditor } from '../../src/ui/TaskQueryVisualEditor';
import {
    type VisualNode,
    createVisualRule,
    isVisualInstruction,
    readVisualQuery,
    validateVisualConditions,
    visualFields,
} from '../../src/ui/TaskQueryVisualModel';
import { emptyFields } from '../../src/ui/TaskQueryBuilderModel';
import { sampleVisualQuery, visualContext } from '../../src/ui/TaskQueryVisualPreview';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { createTestTasksFile } from '../TestingTools/TasksFileHelpers';

window.moment = moment;

const resetReleaseStressState = () => {
    vi.restoreAllMocks();
    GlobalFilter.getInstance().reset();
    GlobalFilter.getInstance().setRemoveGlobalFilter(false);
    GlobalQuery.getInstance().reset();
    resetSettings();
};

beforeEach(resetReleaseStressState);
afterEach(() => {
    resetReleaseStressState();
    vi.useRealTimers();
    document.body.replaceChildren();
});

interface ReleaseRecord {
    id: string;
    title: string;
    description: string;
    path: string;
    folder: string;
    tags: string[];
    status: Status;
    priority: Priority;
    due: string | null;
    dependsOn: string[];
}

function buildTask(record: ReleaseRecord) {
    return new TaskBuilder()
        .id(record.id)
        .description(record.description)
        .path(record.path)
        .tags(record.tags)
        .status(record.status)
        .priority(record.priority)
        .dueDate(record.due)
        .dependsOn(record.dependsOn)
        .build();
}

const statuses = [Status.TODO, Status.DONE, Status.IN_PROGRESS, Status.ON_HOLD, Status.CANCELLED, Status.NON_TASK];
const priorities = [Priority.Highest, Priority.High, Priority.Medium, Priority.None, Priority.Low, Priority.Lowest];
const priorityQueryValue: Record<Priority, string> = {
    [Priority.Highest]: 'highest',
    [Priority.High]: 'high',
    [Priority.Medium]: 'medium',
    [Priority.None]: 'none',
    [Priority.Low]: 'low',
    [Priority.Lowest]: 'lowest',
};

function compileRecords(index: number): ReleaseRecord[] {
    const target = index % 6;
    return Array.from({ length: 6 }, (_, slot) => {
        const folder = slot === (target + 1) % 6 ? `Work/Area-${target}/Child` : `Work/Area-${slot}`;
        const tag =
            slot === target
                ? `#release-${index}-${target}`
                : slot === (target + 1) % 6
                  ? `#release-${index}-${target}/child`
                  : slot === (target + 2) % 6
                    ? `#release-${index}-${target}-extra`
                    : `#control-${index}-${slot}`;
        return {
            id: `rls-${index}-${slot}`,
            title: `RLS ${index} row ${slot}`,
            description: `Release ${index} needle-${index}-task-${slot}`,
            path: `${folder}/Plan-${index}-${slot}.md`,
            folder,
            tags: [tag],
            status: statuses[slot],
            priority: priorities[slot],
            due: slot === 0 ? null : `2026-12-${String(10 + slot).padStart(2, '0')}`,
            dependsOn: slot % 2 === 1 ? [`rls-${index}-0`] : [],
        };
    });
}

interface CompileScenario {
    id: string;
    index: number;
}

const compileScenarios: CompileScenario[] = Array.from({ length: 160 }, (_, index) => ({
    id: `RLS-CMP-${String(index + 1).padStart(4, '0')}`,
    index,
}));

function compileRuleAndOracle(index: number) {
    const family = index % 10;
    const target = index % 6;
    const chosenPriority = priorities[(index >> 1) % priorities.length];
    const chosenStatusType = statuses[(index >> 1) % statuses.length].type;

    switch (family) {
        case 0: {
            const value = index % 2 ? 'done' : 'not done';
            return {
                rule: { ...createVisualRule('status'), value },
                matches: (record: ReleaseRecord) => {
                    const done = [StatusType.DONE, StatusType.CANCELLED, StatusType.NON_TASK].includes(
                        record.status.type,
                    );
                    return value === 'done' ? done : !done;
                },
            };
        }
        case 1: {
            const operator = index % 2 ? 'is-not' : 'is';
            return {
                rule: { ...createVisualRule('statusType'), operator, value: chosenStatusType },
                matches: (record: ReleaseRecord) =>
                    operator === 'is'
                        ? record.status.type === chosenStatusType
                        : record.status.type !== chosenStatusType,
            };
        }
        case 2: {
            const operators = ['is', 'is-not', 'above', 'below'] as const;
            const operator = operators[(index >> 2) % operators.length];
            const wanted = Number(chosenPriority);
            return {
                rule: { ...createVisualRule('priority'), operator, value: priorityQueryValue[chosenPriority] },
                matches: (record: ReleaseRecord) => {
                    const actual = Number(record.priority);
                    if (operator === 'is') return actual === wanted;
                    if (operator === 'is-not') return actual !== wanted;
                    if (operator === 'above') return actual < wanted;
                    return actual > wanted;
                },
            };
        }
        case 3: {
            const operator = index % 2 ? 'excludes' : 'includes';
            const value = `needle-${index}-task-${target}`;
            return {
                rule: { ...createVisualRule('description'), operator, value },
                matches: (record: ReleaseRecord) =>
                    operator === 'includes' ? record.description.includes(value) : !record.description.includes(value),
            };
        }
        case 4: {
            const operator = index % 2 ? 'excludes' : 'includes';
            const value = `Area-${target}`;
            return {
                rule: { ...createVisualRule('path'), operator, value },
                matches: (record: ReleaseRecord) =>
                    operator === 'includes' ? record.path.includes(value) : !record.path.includes(value),
            };
        }
        case 5: {
            const operator = index % 2 ? 'excludes' : 'includes';
            const value = `Plan-${index}-${target}.md`;
            return {
                rule: { ...createVisualRule('filename'), operator, value },
                matches: (record: ReleaseRecord) =>
                    operator === 'includes'
                        ? record.path.slice(record.path.lastIndexOf('/') + 1).includes(value)
                        : !record.path.slice(record.path.lastIndexOf('/') + 1).includes(value),
            };
        }
        case 6: {
            const operator = index % 2 ? 'contains-children' : 'is';
            const value = `Work/Area-${target}`;
            return {
                rule: { ...createVisualRule('folder'), operator, value },
                matches: (record: ReleaseRecord) =>
                    operator === 'is' ? record.folder === value : record.folder.startsWith(value + '/'),
            };
        }
        case 7: {
            const operators = ['exact', 'with-descendants', 'contains'] as const;
            const operator = operators[(index >> 1) % operators.length];
            const value = `#release-${index}-${target}`;
            return {
                rule: { ...createVisualRule('tag'), operator, value },
                matches: (record: ReleaseRecord) =>
                    record.tags.some((tag) =>
                        operator === 'exact'
                            ? tag === value
                            : operator === 'with-descendants'
                              ? tag === value || tag.startsWith(value + '/')
                              : tag.includes(value),
                    ),
            };
        }
        case 8: {
            const operators = [
                'on',
                'before',
                'after',
                'on-or-before',
                'on-or-after',
                'between',
                'no-date',
                'has-date',
            ] as const;
            const operator = operators[(index >> 1) % operators.length];
            const start = `2026-12-${String(10 + Math.max(1, target)).padStart(2, '0')}`;
            const end = `2026-12-${String(10 + Math.min(5, target + 2)).padStart(2, '0')}`;
            return {
                rule: {
                    ...createVisualRule('due'),
                    operator,
                    value: ['no-date', 'has-date'].includes(operator) ? '' : start,
                    end: operator === 'between' ? end : '',
                },
                matches: (record: ReleaseRecord) => {
                    if (operator === 'no-date') return record.due === null;
                    if (operator === 'has-date') return record.due !== null;
                    if (record.due === null) return false;
                    if (operator === 'on') return record.due === start;
                    if (operator === 'before') return record.due < start;
                    if (operator === 'after') return record.due > start;
                    if (operator === 'on-or-before') return record.due <= start;
                    if (operator === 'on-or-after') return record.due >= start;
                    return record.due >= start && record.due <= end;
                },
            };
        }
        default: {
            const operator = index % 2 ? 'none' : 'has';
            return {
                rule: { ...createVisualRule('dependsOn'), operator },
                matches: (record: ReleaseRecord) =>
                    operator === 'has' ? record.dependsOn.length > 0 : record.dependsOn.length === 0,
            };
        }
    }
}

describe('Tasks release stress · compile visual conditions and execute through Query', () => {
    it.each(compileScenarios)('$id compiles and applies one typed visual rule', ({ index }) => {
        const records = compileRecords(index);
        const { rule, matches: oracle } = compileRuleAndOracle(index);
        expect(validateVisualConditions([rule])).toBe('');

        const source = readVisualQuery('').write(emptyFields, [rule]);
        expect(isVisualInstruction(source)).toBe(true);
        const query = new Query(source);
        expect(query.error).toBeUndefined();
        const actual = query
            .applyQueryToTasks(records.map(buildTask))
            .groups.flatMap((group) => group.tasks.map((task) => task.id))
            .sort();
        const expected = records
            .filter(oracle)
            .map((record) => record.id)
            .sort();
        expect(actual).toEqual(expected);
    });
});

function booleanLeaf(index: number, leaf: number): VisualNode {
    return {
        kind: 'rule',
        field: 'description',
        operator: 'includes',
        value: `flag-${index}-${leaf}`,
        end: '',
    };
}

const modes = ['all', 'any', 'none'] as const;

function booleanTree(index: number): VisualNode {
    const base = (index * 5) % 7;
    return {
        kind: 'group',
        mode: modes[index % 3],
        children: [
            booleanLeaf(index, base),
            {
                kind: 'group',
                mode: modes[(index + 1) % 3],
                children: [
                    booleanLeaf(index, (base + 1) % 7),
                    {
                        kind: 'group',
                        mode: modes[(index + 2) % 3],
                        children: [booleanLeaf(index, (base + 2) % 7), booleanLeaf(index, (base + 3) % 7)],
                    },
                ],
            },
            booleanLeaf(index, (base + 4) % 7),
        ],
    };
}

function booleanOracle(node: VisualNode, description: string): boolean {
    if (node.kind === 'rule') return description.includes(node.value);
    const values = node.children.map((child) => booleanOracle(child, description));
    if (node.mode === 'all') return values.every(Boolean);
    if (node.mode === 'any') return values.some(Boolean);
    return values.every((value) => !value);
}

const booleanScenarios = Array.from({ length: 80 }, (_, index) => ({
    id: `RLS-BOOL-${String(index + 1).padStart(4, '0')}`,
    index,
}));

describe('Tasks release stress · nested all/any/none truth tables', () => {
    it.each(booleanScenarios)('$id preserves nested Boolean truth-table results', ({ index }) => {
        const tree = booleanTree(index);
        const records = Array.from({ length: 14 }, (_, taskIndex) => {
            const description = `Boolean case ${index} row ${taskIndex}`;
            const flags = Array.from({ length: 7 }, (_, leaf) => {
                const bit = (taskIndex * 13 + index * 7 + leaf * 11 + taskIndex * leaf) % 9;
                return bit < 4 ? `flag-${index}-${leaf}` : '';
            }).filter(Boolean);
            return {
                id: `bool-${index}-${taskIndex}`,
                title: description,
                description: [description, ...flags].join(' '),
                path: `Boolean/${index}/${taskIndex}.md`,
                folder: `Boolean/${index}`,
                tags: [],
                status: Status.TODO,
                priority: Priority.None,
                due: null,
                dependsOn: [],
            } satisfies ReleaseRecord;
        });
        const source = readVisualQuery('').write(emptyFields, [tree]);
        const query = new Query(source);
        expect(query.error).toBeUndefined();
        const actual = query
            .applyQueryToTasks(records.map(buildTask))
            .groups.flatMap((group) => group.tasks.map((task) => task.id))
            .sort();
        const expected = records
            .filter((record) => booleanOracle(tree, record.description))
            .map((record) => record.id)
            .sort();
        expect(actual).toEqual(expected);
    });
});

const preservationScenarios = Array.from({ length: 60 }, (_, index) => ({
    id: `RLS-EDIT-${String(index + 1).padStart(4, '0')}`,
    index,
}));

describe('Tasks release stress · read, edit and preserve hand-written query text', () => {
    it.each(preservationScenarios)('$id edits one visual rule without damaging surrounding source', ({ index }) => {
        const eol = index % 2 ? '\n' : '\r\n';
        const indent = ['  ', '\t', '    ', ''][index % 4];
        const old = `old-${index}`;
        const next = `updated-${index}`;
        const lines = [
            `${indent}# release stress ${index}`,
            `${indent}(description regex matches /${old}/i)`,
            `${indent}hide edit button`,
            `${indent}# keep this comment ${index}`,
            `${indent}(priority is high)`,
            `${indent}custom manual instruction ${index} \\`,
            `${indent}  continuation tail ${index}`,
            `${indent}# footer ${index}`,
        ];
        const source = lines.join(eol) + (index % 3 === 0 ? eol : '');
        const model = readVisualQuery(source);
        expect(model.conditions).toHaveLength(2);
        expect(model.write(model.values, model.conditions)).toBe(source);

        const changed = model.conditions.map((node) =>
            node.kind === 'rule' && node.field === 'description' ? { ...node, value: next } : node,
        );
        const updated = model.write(model.values, changed);
        expect(updated).toContain(`${indent}(description regex matches /${next}/i)`);
        expect(updated).toContain(`${indent}(priority is high)`);
        expect(updated).toContain(`${indent}# release stress ${index}`);
        expect(updated).toContain(`${indent}# keep this comment ${index}`);
        expect(updated).toContain(
            `${indent}custom manual instruction ${index} \\${eol}${indent}  continuation tail ${index}`,
        );
        expect(updated).toContain(`${indent}# footer ${index}`);
        expect(readVisualQuery(updated).conditions).toMatchObject([
            { kind: 'rule', field: 'description', value: next },
            { kind: 'rule', field: 'priority', operator: 'is', value: 'high' },
        ]);
    });
});

function fileWithProperties(path: string, properties: Record<string, unknown>) {
    const file = createTestTasksFile(path);
    const hasProperty = (name: string) => Object.prototype.hasOwnProperty.call(properties, name);
    vi.spyOn(file, 'hasProperty').mockImplementation(hasProperty);
    vi.spyOn(file, 'property').mockImplementation((name) => (hasProperty(name) ? properties[name] : null));
    return file;
}

const previewScenarios = [
    ...Array.from({ length: 12 }, (_, index) => ({
        id: `RLS-PREV-NOTE-${String(index + 1).padStart(2, '0')}`,
        kind: 'note',
        index,
    })),
    ...Array.from({ length: 12 }, (_, index) => ({
        id: `RLS-PREV-GLOBAL-${String(index + 1).padStart(2, '0')}`,
        kind: 'global',
        index,
    })),
    ...Array.from({ length: 12 }, (_, index) => ({
        id: `RLS-PREV-FILTER-${String(index + 1).padStart(2, '0')}`,
        kind: 'filter',
        index,
    })),
    ...Array.from({ length: 8 }, (_, index) => ({
        id: `RLS-PREV-IGNORE-${String(index + 1).padStart(2, '0')}`,
        kind: 'ignore',
        index,
    })),
    ...Array.from({ length: 8 }, (_, index) => ({
        id: `RLS-PREV-DEPEND-${String(index + 1).padStart(2, '0')}`,
        kind: 'dependency',
        index,
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
        id: `RLS-PREV-GROUP-${String(index + 1).padStart(2, '0')}`,
        kind: 'grouped',
        index,
    })),
    ...Array.from({ length: 4 }, (_, index) => ({
        id: `RLS-PREV-UNSAFE-${String(index + 1).padStart(2, '0')}`,
        kind: 'unsafe',
        index,
    })),
];

describe('Tasks release stress · preview context, dependencies and grouped results', () => {
    it.each(previewScenarios)('$id reports the right preview mode and result', ({ kind, index }) => {
        if (kind === 'note') {
            const file = fileWithProperties(`Project/Note-${index}.md`, {
                TQ_extra_instructions: `description includes note-${index}`,
            });
            const target = new TaskBuilder().description(`note-${index} block-${index}`).build();
            const hidden = new TaskBuilder().description(`block-${index} only`).build();
            const source = `description includes block-${index}`;
            expect(visualContext(source, file).noteSource).toContain(`description includes note-${index}`);
            expect(sampleVisualQuery([target, hidden], source, file)).toMatchObject({
                mode: 'exact',
                count: 1,
                total: 1,
                examples: [target],
            });
            return;
        }

        if (kind === 'global') {
            GlobalQuery.getInstance().set(`path includes Workspace/Area-${index}`);
            const target = new TaskBuilder()
                .description(`signal-${index} target`)
                .path(`Workspace/Area-${index}/A.md`)
                .build();
            const wrongPath = new TaskBuilder()
                .description(`signal-${index} wrong path`)
                .path(`Archive/Area-${index}/B.md`)
                .build();
            const wrongText = new TaskBuilder().description('unrelated').path(`Workspace/Area-${index}/C.md`).build();
            const result = sampleVisualQuery([target, wrongPath, wrongText], `description includes signal-${index}`);
            expect(result).toMatchObject({ mode: 'exact', count: 1, total: 1, examples: [target] });
            return;
        }

        if (kind === 'filter') {
            const filter = `#indexed-${index}`;
            GlobalFilter.getInstance().set(filter);
            const indexed = new TaskBuilder().description(`already indexed ${index}`).build();
            const result = sampleVisualQuery([indexed], '');
            expect(visualContext('', undefined).globalFilter).toBe(filter);
            expect(result).toMatchObject({ mode: 'exact', count: 1, total: 1, examples: [indexed] });
            return;
        }

        if (kind === 'ignore') {
            GlobalQuery.getInstance().set(`path includes Workspace/Area-${index}`);
            const target = new TaskBuilder().description(`visible-${index}`).path(`Archive/A-${index}.md`).build();
            expect(visualContext(`ignore global query\ndescription includes visible-${index}`).ignoresGlobal).toBe(
                true,
            );
            expect(
                sampleVisualQuery([target], `ignore global query\ndescription includes visible-${index}`),
            ).toMatchObject({
                mode: 'exact',
                count: 1,
                total: 1,
                examples: [target],
            });
            return;
        }

        if (kind === 'dependency') {
            const blocker = new TaskBuilder().id(`blocker-${index}`).description(`blocker-${index}`).build();
            const blocked = new TaskBuilder()
                .id(`blocked-${index}`)
                .description(`blocked-${index}`)
                .dependsOn([`blocker-${index}`])
                .build();
            const missing = new TaskBuilder()
                .id(`missing-${index}`)
                .description(`missing-${index}`)
                .dependsOn(['absent'])
                .build();
            expect(sampleVisualQuery([blocker, blocked, missing], 'is blocked').mode).toBe('deferred');
            expect(sampleVisualQuery([blocker, blocked, missing], 'is blocked', undefined, true)).toMatchObject({
                mode: 'exact',
                count: 1,
                total: 1,
                examples: [blocked],
            });
            return;
        }

        if (kind === 'grouped') {
            const tasks = Array.from({ length: 500 }, (_, taskIndex) =>
                new TaskBuilder()
                    .description(`grouped ${index} row ${taskIndex}`)
                    .path(`Project/${taskIndex % 250}/Task-${taskIndex}.md`)
                    .build(),
            );
            const filterOnly = sampleVisualQuery(tasks, 'group by folder\nlimit groups 1');
            expect(filterOnly).toMatchObject({ mode: 'filter-only', count: 500, total: 500 });
            const exact = sampleVisualQuery(tasks, 'group by folder\nlimit groups 1', undefined, true);
            expect(exact).toMatchObject({ mode: 'exact', count: 250, total: 500 });
            return;
        }

        expect(sampleVisualQuery([], 'filter by function task => true')).toMatchObject({ mode: 'unavailable' });
    });
});

function setControlValue(element: HTMLInputElement | HTMLSelectElement, value: string, eventType = 'change') {
    element.value = value;
    element.dispatchEvent(new Event(eventType, { bubbles: true }));
}

const editorScenarios = Array.from({ length: 20 }, (_, index) => ({
    id: `RLS-UI-EDITOR-${String(index + 1).padStart(2, '0')}`,
    index,
}));

describe('Tasks release stress · native condition editor interactions', () => {
    it.each(editorScenarios)('$id changes a nested group mode and emits the edited tree', ({ index }) => {
        const parent = document.createElement('div');
        document.body.append(parent);
        const selectedMode = modes[index % modes.length];
        const nextMode = modes[(index + 1) % modes.length];
        const fieldKeys = Object.keys(visualFields);
        const field = fieldKeys[index % fieldKeys.length];
        const operator = visualFields[field].operators[0];
        const leaf: VisualNode = {
            kind: 'rule',
            field,
            operator: operator.id,
            value:
                operator.choices?.[0]?.[0] ??
                (operator.input === 'none' ? '' : operator.input === 'number' ? '1' : 'sample'),
            end: '',
        };
        const initial: VisualNode[] = [
            {
                kind: 'group',
                mode: selectedMode,
                children: [
                    leaf,
                    {
                        kind: 'group',
                        mode: modes[(index + 2) % modes.length],
                        children: [
                            { ...createVisualRule('description'), operator: 'includes', value: `entry-${index}` },
                        ],
                    },
                ],
            },
        ];
        const onChange = vi.fn<(nodes: VisualNode[]) => void>();
        const editor = new TaskQueryVisualEditor(parent, initial, onChange);
        const group = parent.querySelector<HTMLElement>('[data-query-group][data-query-path="0"]')!;
        const mode = group.querySelector<HTMLSelectElement>('[data-query-group-mode]')!;
        setControlValue(mode, nextMode);
        expect(group.dataset.queryMode).toBe(nextMode);
        expect(onChange).toHaveBeenCalledOnce();
        expect(onChange.mock.lastCall?.[0][0]).toMatchObject({ kind: 'group', mode: nextMode });
        editor.dispose();
    });
});

const modalScenarios = Array.from({ length: 20 }, (_, index) => ({
    id: `RLS-UI-MODAL-${String(index + 1).padStart(2, '0')}`,
    index,
}));

function modalFixture(index: number) {
    const file = new TasksFile(`Release/Modal-${index}.md`);
    const tasks = [new TaskBuilder().description(`modal preview ${index}`).build()];
    const pluginMock = {
        app: {
            vault: { getMarkdownFiles: () => [] },
            workspace: { on: vi.fn(() => undefined), offref: vi.fn() },
        },
        getState: vi.fn(() => 'Warm'),
        getTasks: vi.fn(() => tasks),
    };
    const save = vi.fn();
    const modal = new TaskQueryBuilderModal(pluginMock as unknown as TasksPlugin, file, undefined, save);
    return { modal, save };
}

function valueForVisualOperator(
    field: string,
    operator: (typeof visualFields)[string]['operators'][number],
    index: number,
) {
    if (operator.input === 'none') return { value: '', end: '' };
    if (operator.input === 'choice')
        return { value: operator.choices?.[index % (operator.choices.length || 1)]?.[0] ?? '', end: '' };
    if (operator.input === 'date') return { value: `2026-12-${String(10 + (index % 10)).padStart(2, '0')}`, end: '' };
    if (operator.input === 'range') return { value: '2026-12-10', end: '2026-12-20' };
    if (operator.input === 'number') return { value: String(1 + (index % 30)), end: '' };
    return { value: field === 'tag' ? `#modal-${index}` : `modal-${index}`, end: '' };
}

describe('Tasks release stress · builder form saves composed conditions', () => {
    it.each(modalScenarios)('$id saves one valid form state through the modal callback', async ({ index }) => {
        vi.useFakeTimers();
        const { modal, save } = modalFixture(index);
        modal.onOpen();
        const fieldKeys = Object.keys(visualFields);
        const field = fieldKeys[index % fieldKeys.length];
        const definition = visualFields[field];
        const operator = definition.operators[index % definition.operators.length];
        const values = valueForVisualOperator(field, operator, index);
        const root = modal.contentEl.querySelector<HTMLElement>('[data-query-editor]')!;
        root.querySelector<HTMLButtonElement>('[data-query-add-rule]')!.click();
        const row = root.querySelector<HTMLElement>('[data-query-rule]')!;
        setControlValue(row.querySelector<HTMLSelectElement>('[data-query-field]')!, field);
        setControlValue(row.querySelector<HTMLSelectElement>('[data-query-operator]')!, operator.id);
        const value = row.querySelector<HTMLInputElement | HTMLSelectElement>('[data-query-value]');
        if (value) setControlValue(value, values.value, value instanceof HTMLInputElement ? 'input' : 'change');
        const end = row.querySelector<HTMLInputElement>('[data-query-end]');
        if (end) setControlValue(end, values.end, 'input');

        modal.contentEl.querySelector<HTMLButtonElement>('[data-query-apply]')!.click();
        await Promise.resolve();
        expect(save).toHaveBeenCalledOnce();
        const saved = save.mock.calls[0][0] as string;
        expect(readVisualQuery(saved).conditions).toHaveLength(1);
        expect(new Query(saved).error).toBeUndefined();
        expect(saved).toContain('not done');
    });
});

const declaredScenarioCount =
    compileScenarios.length +
    booleanScenarios.length +
    preservationScenarios.length +
    previewScenarios.length +
    editorScenarios.length +
    modalScenarios.length;
if (declaredScenarioCount !== 400) throw new Error(`Expected 400 stress scenarios, found ${declaredScenarioCount}.`);

import { TaskQueryVisualEditor } from '../../src/ui/TaskQueryVisualEditor';
import { type VisualNode, visualFields } from '../../src/ui/TaskQueryVisualModel';

type FieldDefinition = (typeof visualFields)[keyof typeof visualFields];

function findFieldWithInput(input: string): [string, FieldDefinition] {
    const entry = Object.entries(visualFields).find(([, field]) =>
        field.operators.some((operator) => operator.input === input),
    );
    if (!entry) throw new Error(`No visual field uses ${input} input`);
    return entry as [string, FieldDefinition];
}

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string, eventType = 'change') {
    element.value = value;
    element.dispatchEvent(new Event(eventType, { bubbles: true }));
}

describe('Task query visual editor', () => {
    let parent: HTMLDivElement;
    let editor: TaskQueryVisualEditor;
    let onChange: ReturnType<typeof vi.fn<(nodes: VisualNode[]) => void>>;

    beforeEach(() => {
        parent = document.createElement('div');
        document.body.append(parent);
        onChange = vi.fn<(nodes: VisualNode[]) => void>();
    });

    afterEach(() => {
        editor?.dispose();
        parent.remove();
    });

    it('adds an empty rule, then reveals typed values only after field and operator selection', () => {
        editor = new TaskQueryVisualEditor(parent, [], onChange);
        const root = parent.querySelector<HTMLElement>('[data-query-editor]')!;
        root.querySelector<HTMLButtonElement>('[data-query-add-rule]')!.click();
        const row = root.querySelector<HTMLElement>('[data-query-rule]')!;
        const fieldSelect = row.querySelector<HTMLSelectElement>('[data-query-field]')!;
        expect(fieldSelect.value).toBe('');
        expect(row.querySelector('[data-query-operator]')).toBeNull();
        expect(row.querySelector('[data-query-value]')).toBeNull();
        expect(row.querySelector<HTMLInputElement>('[data-query-field-search]')!.hidden).toBe(false);

        const [fieldKey, definition] = findFieldWithInput('text');
        setValue(fieldSelect, fieldKey);
        expect(row.querySelector('[data-query-value]')).toBeNull();
        expect(row.querySelector<HTMLInputElement>('[data-query-field-search]')!.hidden).toBe(true);
        const reveal = row.querySelector<HTMLButtonElement>('[data-query-field-search-toggle]')!;
        expect(reveal.hidden).toBe(false);
        reveal.click();
        expect(document.activeElement).toBe(row.querySelector('[data-query-field-search]'));

        const operatorDefinition = definition.operators.find((operator) => operator.input === 'text')!;
        const operator = row.querySelector<HTMLSelectElement>('[data-query-operator]')!;
        setValue(operator, operatorDefinition.id);
        const value = row.querySelector<HTMLInputElement>('[data-query-value]')!;
        expect(value.type).toBe('text');

        onChange.mockClear();
        value.value = 'weekly review';
        value.dispatchEvent(new Event('input', { bubbles: true }));
        expect(row.querySelector('[data-query-value]')).toBe(value);
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange.mock.lastCall?.[0]).toEqual([
            expect.objectContaining({
                kind: 'rule',
                field: fieldKey,
                operator: operatorDefinition.id,
                value: 'weekly review',
            }),
        ]);
    });

    it('uses native date inputs and accepts typed tag values', () => {
        editor = new TaskQueryVisualEditor(parent, [], onChange);
        const root = parent.querySelector<HTMLElement>('[data-query-editor]')!;
        const addRule = () => root.querySelector<HTMLButtonElement>('[data-query-add-rule]')!.click();
        const dateField = findFieldWithInput('date');
        addRule();
        let row = root.querySelector<HTMLElement>('[data-query-rule]')!;
        setValue(row.querySelector<HTMLSelectElement>('[data-query-field]')!, dateField[0]);
        const dateOperator = dateField[1].operators.find((operator) => operator.input === 'date')!;
        setValue(row.querySelector<HTMLSelectElement>('[data-query-operator]')!, dateOperator.id);
        let value = row.querySelector<HTMLInputElement>('[data-query-value]')!;
        expect(value.type).toBe('date');
        value.value = '2026-12-13';
        value.dispatchEvent(new Event('input', { bubbles: true }));
        expect(value.value).toBe('2026-12-13');

        const rangeOperator = dateField[1].operators.find((operator) => operator.input === 'range');
        if (!rangeOperator) throw new Error('No date range operator is available');
        addRule();
        row = Array.from(root.querySelectorAll<HTMLElement>('[data-query-rule]')).pop()!;
        setValue(row.querySelector<HTMLSelectElement>('[data-query-field]')!, dateField[0]);
        setValue(row.querySelector<HTMLSelectElement>('[data-query-operator]')!, rangeOperator.id);
        const start = row.querySelector<HTMLInputElement>('[data-query-value]')!;
        const end = row.querySelector<HTMLInputElement>('[data-query-end]')!;
        expect(start.type).toBe('date');
        expect(end.type).toBe('date');
        setValue(start, '2026-12-01', 'input');
        setValue(end, '2026-12-13', 'input');

        const tagField = Object.entries(visualFields).find(
            ([key, field]) =>
                /tag/i.test(key + field.label) && field.operators.some((operator) => operator.input === 'text'),
        );
        if (!tagField) throw new Error('No typed tag field is available');
        addRule();
        row = Array.from(root.querySelectorAll<HTMLElement>('[data-query-rule]')).pop()!;
        setValue(row.querySelector<HTMLSelectElement>('[data-query-field]')!, tagField[0]);
        const tagOperator = tagField[1].operators.find((operator) => operator.input === 'text')!;
        setValue(row.querySelector<HTMLSelectElement>('[data-query-operator]')!, tagOperator.id);
        value = row.querySelector<HTMLInputElement>('[data-query-value]')!;
        expect(value.type).toBe('text');
        expect(value.placeholder).toContain('#');
        value.value = '#project';
        value.dispatchEvent(new Event('input', { bubbles: true }));
        expect(onChange).toHaveBeenLastCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ field: tagField[0], operator: tagOperator.id, value: '#project' }),
            ]),
        );
    });

    it('creates all/any/none groups and labels root and local exclusions', () => {
        editor = new TaskQueryVisualEditor(parent, [], onChange);
        const root = parent.querySelector<HTMLElement>('[data-query-editor]')!;
        root.querySelector<HTMLButtonElement>('[data-query-exclude]')!.click();
        let groups = Array.from(root.querySelectorAll<HTMLElement>('[data-query-group]'));
        expect(groups).toHaveLength(1);
        expect(groups[0].dataset.queryMode).toBe('none');
        expect(groups[0].querySelector('[data-query-scope]')?.textContent).toContain('Достаточно одного совпадения');
        const exclusion = groups[0].querySelector<HTMLSelectElement>('[data-query-group-mode]')!;
        expect(exclusion.selectedOptions[0].textContent).toBe('Исключить из всего списка');

        root.querySelector<HTMLButtonElement>('[data-query-add-group]')!.click();
        groups = Array.from(root.querySelectorAll<HTMLElement>('[data-query-group]'));
        const rootGroup = groups.find((group) => group.dataset.queryPath === '1')!;
        expect(rootGroup.dataset.queryMode).toBe('all');
        const rootMode = rootGroup.querySelector<HTMLSelectElement>('[data-query-group-mode]')!;
        setValue(rootMode, 'any');
        expect(rootGroup.dataset.queryMode).toBe('any');

        root.querySelector<HTMLButtonElement>('[data-query-add-group][data-query-parent-path="1"]')!.click();
        const nestedGroup = Array.from(root.querySelectorAll<HTMLElement>('[data-query-group]')).find(
            (group) => group.dataset.queryPath === '1.0',
        )!;
        expect(nestedGroup.dataset.queryMode).toBe('all');
        setValue(nestedGroup.querySelector<HTMLSelectElement>('[data-query-group-mode]')!, 'none');
        expect(nestedGroup.querySelector('[data-query-scope]')?.textContent).toContain('Эта группа подходит');
    });

    it('opens a deep branch and restores focus to its opener on return', () => {
        const [field, definition] = Object.entries(visualFields)[0] as [string, FieldDefinition];
        const operator = definition.operators[0];
        const rule: VisualNode = { kind: 'rule', field, operator: operator.id, value: '', end: '' };
        const initial: VisualNode[] = [
            {
                kind: 'group',
                mode: 'all',
                children: [
                    {
                        kind: 'group',
                        mode: 'any',
                        children: [{ kind: 'group', mode: 'none', children: [rule] }],
                    },
                ],
            },
        ];
        editor = new TaskQueryVisualEditor(parent, initial, onChange);
        const root = parent.querySelector<HTMLElement>('[data-query-editor]')!;
        const opener = root.querySelector<HTMLButtonElement>('[data-query-branch-open][data-query-path="0.0.0"]')!;
        opener.click();
        expect(root.querySelector('[data-query-branch-back]')).not.toBeNull();
        expect(root.querySelector('[data-query-rule][data-query-path="0.0.0.0"]')).not.toBeNull();
        expect(editor.collapseBranch()).toBe(true);
        const restored = root.querySelector<HTMLButtonElement>('[data-query-branch-open][data-query-path="0.0.0"]')!;
        expect(document.activeElement).toBe(restored);
        expect(editor.collapseBranch()).toBe(false);
    });

    it('focuses an incomplete rule inside a separately opened branch and resets to no extra conditions', () => {
        const [field] = findFieldWithInput('text');
        const initial: VisualNode[] = [
            {
                kind: 'group',
                mode: 'all',
                children: [
                    {
                        kind: 'group',
                        mode: 'all',
                        children: [
                            {
                                kind: 'group',
                                mode: 'any',
                                children: [{ kind: 'rule', field: '', operator: '', value: '', end: '' }],
                            },
                        ],
                    },
                ],
            },
        ];
        expect(field).toBeTruthy();
        editor = new TaskQueryVisualEditor(parent, initial, onChange);
        expect(editor.focusIncomplete()).toBe(true);
        expect(document.activeElement).toBe(parent.querySelector('[data-query-field][data-query-path="0.0.0.0"]'));
        editor.reset();
        expect(parent.querySelectorAll('[data-query-group]')).toHaveLength(0);
        expect(parent.querySelector('[data-query-empty]')).toBeNull();
        expect(onChange).not.toHaveBeenCalled();
    });
});

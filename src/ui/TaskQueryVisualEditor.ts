import type { VisualNode } from './TaskQueryVisualModel';
import { type VisualField, createVisualRule, visualFields } from './TaskQueryVisualModel';

type VisualRule = Extract<VisualNode, { kind: 'rule' }>;
type VisualGroup = Extract<VisualNode, { kind: 'group' }>;
type VisualOperator = VisualField['operators'][number];
type EditorAction = 'rule' | 'group' | 'exclude';
type GroupAction = Exclude<EditorAction, 'exclude'>;
type IncompleteTarget = { kind: 'rule'; rule: VisualRule; path: number[] } | { kind: 'empty-group'; path: number[] };

const fieldsById: Readonly<Record<string, VisualField>> = visualFields;

const modes = [
    ['all', 'Все условия'],
    ['any', 'Хотя бы одно'],
    ['none', 'Ни одно'],
] as const;
const modeHints = {
    all: 'Должны совпасть все условия ниже.',
    any: 'Достаточно совпадения с любым условием ниже.',
    none: 'Эта группа подходит, если ни одно условие внутри не совпало.',
} as const;

const frequentFields = ['status', 'description', 'due', 'priority', 'path', 'tag', 'created', 'scheduled', 'start'];
const maxVisibleGroupDepth = 2;

function cloneNodes(nodes: VisualNode[]): VisualNode[] {
    return nodes.map((node) => (node.kind === 'rule' ? { ...node } : { ...node, children: cloneNodes(node.children) }));
}

function pathKey(path: number[]) {
    return path.join('.');
}

function fieldLabel(field: string) {
    return fieldsById[field]?.label ?? field;
}

function operatorFor(rule: VisualRule): VisualOperator | undefined {
    return fieldsById[rule.field]?.operators.find((operator) => operator.id === rule.operator);
}

function makeEmptyRule(): VisualRule {
    const rule = createVisualRule();
    return { ...rule, field: '', operator: '', value: '', end: '' };
}

function countRules(nodes: VisualNode[]): number {
    return nodes.reduce((total, node) => total + (node.kind === 'rule' ? 1 : countRules(node.children)), 0);
}

function createButton(parent: HTMLElement, text: string) {
    const button = parent.createEl('button', { text, attr: { type: 'button' } });
    button.type = 'button';
    button.textContent = text;
    return button;
}

function createOption(parent: HTMLElement, text: string, value: string) {
    const option = parent.createEl('option', { text });
    option.textContent = text;
    option.value = value;
    return option;
}

/** A compact native editor for the extra boolean conditions in a Tasks query. */
export class TaskQueryVisualEditor {
    private readonly root: HTMLDivElement;
    private readonly toolbar: HTMLDivElement;
    private readonly viewport: HTMLDivElement;
    private nodes: VisualNode[];
    private branchPath: number[] | null = null;
    private returnFocusPath: number[] | null = null;

    constructor(
        parent: HTMLElement,
        initial: VisualNode[],
        private readonly onChange: (nodes: VisualNode[]) => void,
    ) {
        this.nodes = cloneNodes(initial);
        this.root = parent.createDiv({ cls: 'tqv-root' });
        this.root.dataset.queryEditor = '';
        this.toolbar = this.root.createDiv({
            cls: 'tqv-toolbar',
            attr: { role: 'group', 'aria-label': 'Дополнительные условия' },
        });
        this.toolbar.setAttribute('role', 'group');
        this.toolbar.setAttribute('aria-label', 'Дополнительные условия');
        this.addToolbarAction(this.toolbar, 'rule', 'Добавить условие');
        const advanced = this.toolbar.createEl('details', { cls: 'tqv-more' });
        const summary = advanced.createEl('summary');
        summary.textContent = 'Добавить группу или исключение';
        summary.dataset.queryAdvanced = '';
        const advancedActions = advanced.createDiv({ cls: 'tqv-group-actions' });
        this.addToolbarAction(advancedActions, 'group', 'Добавить группу');
        this.addToolbarAction(advancedActions, 'exclude', 'Исключить из всего списка');
        this.viewport = this.root.createDiv({ cls: 'tqv-viewport' });
        this.render();
    }

    reset(nodes: VisualNode[] = []) {
        this.nodes = cloneNodes(nodes);
        this.branchPath = null;
        this.returnFocusPath = null;
        this.render();
    }

    dispose() {
        this.root.remove();
    }

    collapseBranch(): boolean {
        if (this.branchPath === null) return false;
        this.returnFromBranch();
        return true;
    }

    /** Focus the first incomplete rule, opening its containing branch when needed. */
    focusIncomplete(): boolean {
        const incomplete = this.findIncompleteTarget(this.nodes, []);
        if (!incomplete) {
            return false;
        }
        if (incomplete.kind === 'empty-group') {
            const emptyGroup = incomplete.path;
            this.branchPath = emptyGroup.length > maxVisibleGroupDepth + 1 ? emptyGroup.slice(0, -1) : null;
            this.returnFocusPath = this.branchPath ? this.visibleBranchPath(this.branchPath) : null;
            this.render();
            this.focusAction('rule', pathKey(emptyGroup));
            return true;
        }

        const parentPath = incomplete.path.slice(0, -1);
        this.branchPath = parentPath.length > maxVisibleGroupDepth ? parentPath : null;
        this.returnFocusPath = this.branchPath ? this.visibleBranchPath(this.branchPath) : null;
        this.render();
        const row = Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-query-rule]')).find(
            (element) => element.dataset.queryPath === pathKey(incomplete.path),
        );
        row?.querySelector<HTMLElement>(this.missingControl(incomplete.rule))?.focus();
        return true;
    }

    private addToolbarAction(container: HTMLElement, action: EditorAction, text: string) {
        const button = createButton(container, text);
        button.classList.add('tqv-action');
        if (action === 'rule') button.dataset.queryAddRule = '';
        if (action === 'group') button.dataset.queryAddGroup = '';
        if (action === 'exclude') button.dataset.queryExclude = '';
        button.dataset.queryParentPath = '';
        button.addEventListener('click', () => this.addNode([], action));
    }

    private render() {
        this.toolbar.hidden = this.branchPath !== null;
        this.viewport.empty();
        if (this.branchPath === null) this.renderNodes(this.nodes, this.viewport, 0, []);
        else this.renderBranch(this.branchPath);
    }

    private renderBranch(path: number[]) {
        const group = this.getNode(path);
        if (!group || group.kind !== 'group') {
            this.branchPath = null;
            this.returnFocusPath = null;
            this.render();
            return;
        }

        const header = this.viewport.createDiv({ cls: 'tqv-branch-header' });
        header.dataset.queryGroup = '';
        header.dataset.queryMode = group.mode;
        header.dataset.queryPath = pathKey(path);
        const back = createButton(header, '← К условиям');
        back.setAttribute('aria-label', 'Вернуться к условиям');
        back.dataset.queryBranchBack = '';
        back.addEventListener('click', () => this.returnFromBranch());
        this.renderModeControl(header, group, path);
        const remove = createButton(header, 'Удалить группу');
        remove.classList.add('tqv-remove');
        remove.dataset.queryRemove = '';
        remove.dataset.queryPath = pathKey(path);
        remove.addEventListener('click', () => {
            this.removeNode(path);
            this.branchPath = null;
            this.returnFocusPath = null;
            this.render();
            this.focusAction('group', '');
        });

        this.renderChildren(group, this.viewport, 0, path);
        this.renderGroupActions(this.viewport, path);
    }

    private returnFromBranch() {
        const path = this.returnFocusPath ?? this.branchPath;
        if (!path) return;
        this.branchPath = null;
        this.returnFocusPath = null;
        this.render();
        const button = Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-query-branch-open]')).find(
            (element) => element.dataset.queryPath === pathKey(path),
        );
        if (button) {
            button.focus();
            return;
        }
        const addButton = Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-query-add-rule]')).find(
            (element) => element.dataset.queryParentPath === pathKey(path),
        );
        addButton?.focus();
    }

    private renderNodes(
        nodes: VisualNode[],
        container: HTMLElement,
        groupDepth: number,
        parentPath: number[],
        conjunction?: 'и' | 'или',
    ) {
        if (nodes.length === 0) {
            if (parentPath.length > 0) {
                const empty = container.createDiv({ cls: 'tqv-empty', text: 'Добавьте условие или группу.' });
                empty.dataset.queryEmpty = '';
            }
            return;
        }

        nodes.forEach((node, index) => {
            if (index && conjunction) container.createDiv({ cls: 'tqv-join' }).textContent = conjunction;
            const path = [...parentPath, index];
            if (node.kind === 'rule') this.renderRule(node, container, path);
            else this.renderGroup(node, container, path, groupDepth);
        });
    }

    private renderChildren(group: VisualGroup, container: HTMLElement, groupDepth: number, parentPath: number[]) {
        const children = container.createDiv({ cls: 'tqv-children' });
        this.renderNodes(group.children, children, groupDepth, parentPath, group.mode === 'all' ? 'и' : 'или');
    }

    private renderGroup(group: VisualGroup, container: HTMLElement, path: number[], groupDepth: number) {
        const section = container.createDiv({ cls: 'tqv-group', attr: { role: 'group' } });
        section.setAttribute('role', 'group');
        section.dataset.queryGroup = '';
        section.dataset.queryMode = group.mode;
        section.dataset.queryPath = pathKey(path);

        const header = section.createDiv({ cls: 'tqv-group-header' });
        this.renderModeControl(header, group, path);
        const remove = header.createEl('button', {
            text: 'Удалить',
            attr: { type: 'button', 'aria-label': 'Удалить группу' },
        });
        remove.textContent = 'Удалить';
        remove.type = 'button';
        remove.classList.add('tqv-remove');
        remove.dataset.queryRemove = '';
        remove.dataset.queryPath = pathKey(path);
        remove.addEventListener('click', () => this.removeNode(path));

        const childCount = countRules(group.children);
        if (groupDepth >= maxVisibleGroupDepth && group.children.length > 0) {
            const summary = section.createDiv({ cls: 'tqv-branch-summary' });
            summary.createSpan({
                text: childCount
                    ? `${childCount} ${childCount === 1 ? 'условие' : 'условий'} внутри`
                    : 'Вложенная группа',
            });
            const open = createButton(summary, 'Открыть ветку');
            open.classList.add('tqv-branch-open');
            open.dataset.queryBranchOpen = '';
            open.dataset.queryPath = pathKey(path);
            open.addEventListener('click', () => this.openBranch(path));
        } else {
            this.renderChildren(group, section, groupDepth + 1, path);
        }

        this.renderGroupActions(section, path);
    }

    private renderModeControl(container: HTMLElement, group: VisualGroup, path: number[]) {
        const label = container.createEl('label', { cls: 'tqv-mode-control' });
        const select = label.createEl('select', { cls: 'dropdown' });
        select.setAttribute('aria-label', 'Как связаны условия группы');
        select.dataset.queryGroupMode = '';
        select.dataset.queryPath = pathKey(path);
        const scope = container.createSpan({ cls: 'tqv-scope-label' });
        scope.dataset.queryScope = '';
        scope.dataset.queryPath = pathKey(path);
        this.updateScope(scope, group);
        for (const [mode, text] of modes) {
            createOption(select, mode === 'none' && path.length === 1 ? 'Исключить из всего списка' : text, mode);
        }
        select.value = group.mode;
        select.addEventListener('change', () => {
            group.mode = select.value as VisualGroup['mode'];
            const section = container.closest<HTMLElement>('[data-query-group]');
            if (section) {
                section.dataset.queryMode = group.mode;
                const parent = container === section ? this.viewport : section;
                const joins = parent.querySelectorAll<HTMLElement>(':scope > .tqv-children > .tqv-join');
                joins.forEach((join) => (join.textContent = group.mode === 'all' ? 'и' : 'или'));
            }
            this.updateScope(scope, group);
            this.emitChange();
        });
    }

    private updateScope(scope: HTMLElement, group: VisualGroup) {
        const topLevel = !scope.dataset.queryPath?.includes('.');
        scope.textContent = topLevel && group.mode === 'none' ? 'Достаточно одного совпадения.' : modeHints[group.mode];
    }

    private renderGroupActions(container: HTMLElement, path: number[]) {
        const actions = container.createDiv({ cls: 'tqv-group-actions' });
        this.addGroupAction(actions, path, 'rule', 'Добавить условие');
        this.addGroupAction(actions, path, 'group', 'Вложить группу');
    }

    private addGroupAction(container: HTMLElement, parentPath: number[], action: GroupAction, text: string) {
        const button = createButton(container, text);
        button.classList.add('tqv-action');
        if (action === 'rule') button.dataset.queryAddRule = '';
        if (action === 'group') button.dataset.queryAddGroup = '';
        button.dataset.queryParentPath = pathKey(parentPath);
        button.addEventListener('click', () => this.addNode(parentPath, action));
    }

    private renderRule(rule: VisualRule, container: HTMLElement, path: number[]) {
        const row = container.createDiv({ cls: 'tqv-rule', attr: { role: 'group' } });
        row.setAttribute('role', 'group');
        row.dataset.queryRule = '';
        row.dataset.queryPath = pathKey(path);
        this.renderRuleControls(row, rule, path);
    }

    private renderRuleControls(row: HTMLElement, rule: VisualRule, path: number[], focus?: 'field' | 'operator') {
        row.empty();
        const fieldControl = row.createDiv({ cls: 'tqv-field-control' });
        fieldControl.createSpan().textContent = 'Свойство';
        const search = fieldControl.createEl('input', { cls: 'tqv-field-search', type: 'search' });
        search.placeholder = 'Найти свойство';
        search.autocomplete = 'off';
        search.setAttribute('aria-label', 'Найти свойство задачи');
        search.hidden = !!rule.field;
        search.dataset.queryFieldSearch = '';
        const revealSearch = createButton(fieldControl, 'Поиск');
        revealSearch.setAttribute('aria-label', 'Найти свойство задачи');
        revealSearch.classList.add('tqv-search-reveal');
        revealSearch.dataset.queryFieldSearchToggle = '';
        revealSearch.hidden = !rule.field;
        revealSearch.addEventListener('click', () => {
            search.hidden = false;
            revealSearch.hidden = true;
            search.focus();
        });
        const field = fieldControl.createEl('select', {
            cls: 'dropdown',
            attr: { 'aria-label': 'Выберите свойство задачи' },
        });
        field.setAttribute('aria-label', 'Выберите свойство задачи');
        field.dataset.queryField = '';
        field.dataset.queryPath = pathKey(path);
        createOption(field, 'Выберите свойство', '');

        const keys = Object.keys(visualFields);
        const frequent = frequentFields.filter((key) => keys.includes(key));
        const frequentSet = new Set(frequent);
        const other = keys
            .filter((key) => !frequentSet.has(key))
            .sort((left, right) => fieldLabel(left).localeCompare(fieldLabel(right), 'ru'));
        this.renderFieldOptions(field, 'Частые', frequent);
        this.renderFieldOptions(field, 'Все поля', other);
        field.value = rule.field;
        search.addEventListener('input', () => this.filterFields(field, search.value));
        field.addEventListener('change', () => {
            if (field.value === rule.field) return;
            rule.field = field.value;
            rule.operator = '';
            rule.value = '';
            rule.end = '';
            this.renderRuleControls(row, rule, path, 'field');
            this.emitChange();
        });

        const definition = fieldsById[rule.field];
        if (rule.field && definition) {
            const operatorControl = row.createEl('label', { cls: 'tqv-operator-control' });
            operatorControl.createSpan({ text: 'Условие' });
            const operator = operatorControl.createEl('select', {
                cls: 'dropdown',
                attr: { 'aria-label': `Условие для поля «${fieldLabel(rule.field)}»` },
            });
            operator.setAttribute('aria-label', `Условие для поля «${fieldLabel(rule.field)}»`);
            operator.dataset.queryOperator = '';
            operator.dataset.queryPath = pathKey(path);
            createOption(operator, 'Выберите условие', '');
            for (const option of definition.operators) {
                createOption(operator, option.label, option.id);
            }
            operator.value = rule.operator;
            operator.addEventListener('change', () => {
                if (operator.value === rule.operator) return;
                rule.operator = operator.value;
                rule.value = '';
                rule.end = '';
                this.renderRuleControls(row, rule, path, 'operator');
                this.emitChange();
            });
            const selectedOperator = operatorFor(rule);
            if (rule.operator && selectedOperator) this.renderValueControls(row, rule, path, selectedOperator);
        }

        const remove = createButton(row, 'Удалить');
        remove.setAttribute('aria-label', 'Удалить условие');
        remove.classList.add('tqv-remove');
        remove.dataset.queryRemove = '';
        remove.dataset.queryPath = pathKey(path);
        remove.addEventListener('click', () => this.removeNode(path));

        if (focus === 'field') field.focus();
        else if (focus === 'operator') row.querySelector<HTMLSelectElement>('[data-query-operator]')?.focus();
    }

    private renderFieldOptions(field: HTMLSelectElement, label: string, keys: string[]) {
        if (keys.length === 0) return;
        const group = field.createEl('optgroup', { attr: { label } });
        group.label = label;
        group.dataset.queryFieldGroup = '';
        for (const key of keys) {
            const option = createOption(group, fieldLabel(key), key);
            option.dataset.queryFieldOption = '';
            option.dataset.querySearch = (fieldLabel(key) + ' ' + key).toLocaleLowerCase();
        }
    }

    private filterFields(field: HTMLSelectElement, query: string) {
        const needle = query.trim().toLocaleLowerCase();
        for (const option of Array.from(field.querySelectorAll<HTMLOptionElement>('[data-query-field-option]'))) {
            option.hidden = !!needle && !option.dataset.querySearch?.includes(needle) && option.value !== field.value;
        }
        for (const group of Array.from(field.querySelectorAll<HTMLOptGroupElement>('[data-query-field-group]')))
            group.hidden = !Array.from(group.querySelectorAll('option')).some((option) => !option.hidden);
    }

    private renderValueControls(row: HTMLElement, rule: VisualRule, path: number[], operator: VisualOperator) {
        if (operator.input === 'none') return;
        const wrapper = row.createDiv({ cls: 'tqv-value-control' });
        wrapper.createSpan({ text: operator.input === 'range' ? 'Диапазон' : 'Значение' });
        if (operator.input === 'choice') {
            const select = wrapper.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Значение условия' } });
            select.setAttribute('aria-label', 'Значение условия');
            select.dataset.queryValue = '';
            select.dataset.queryPath = pathKey(path);
            createOption(select, 'Выберите значение', '');
            for (const [value, text] of operator.choices ?? []) {
                createOption(select, text, value);
            }
            select.value = rule.value;
            select.addEventListener('change', () => this.updateRuleValue(rule, select, 'value'));
            return;
        }

        const type =
            operator.input === 'date' || operator.input === 'range'
                ? 'date'
                : operator.input === 'number'
                  ? 'number'
                  : 'text';
        this.addValueInput(wrapper, rule, path, 'value', type, 'Значение условия');
        if (operator.input === 'range') this.addValueInput(wrapper, rule, path, 'end', type, 'Конец диапазона');
    }

    private addValueInput(
        wrapper: HTMLElement,
        rule: VisualRule,
        path: number[],
        key: 'value' | 'end',
        type: 'date' | 'number' | 'text',
        ariaLabel: string,
    ) {
        const input = wrapper.createEl('input', { cls: 'tqv-value', type });
        input.setAttribute('aria-label', ariaLabel);
        input.autocomplete = 'off';
        if (type === 'date') {
            input.min = '0001-01-01';
            input.max = '9999-12-31';
        }
        if (type === 'number') {
            input.step = '1';
            input.min = '1';
            input.max = '36500';
        }
        if (key === 'value' && /tag/i.test(rule.field)) input.placeholder = 'Например, #проект';
        if (key === 'value') input.dataset.queryValue = '';
        if (key === 'end') input.dataset.queryEnd = '';
        input.dataset.queryPath = pathKey(path);
        input.value = rule[key];
        input.addEventListener('input', () => this.updateRuleValue(rule, input, key));
    }

    private updateRuleValue(rule: VisualRule, input: HTMLInputElement | HTMLSelectElement, key: 'value' | 'end') {
        if (rule[key] === input.value) return;
        rule[key] = input.value;
        this.emitChange();
    }

    private addNode(parentPath: number[], action: EditorAction) {
        const children = this.childrenAt(parentPath);
        if (!children) return;
        const node: VisualNode =
            action === 'rule'
                ? makeEmptyRule()
                : { kind: 'group', mode: action === 'exclude' ? 'none' : 'all', children: [] };
        children.push(node);
        if (this.branchPath === null && parentPath.length > maxVisibleGroupDepth) {
            this.branchPath = [...parentPath];
            this.returnFocusPath = this.visibleBranchPath(parentPath);
        }
        this.render();
        const path = [...parentPath, children.length - 1];
        if (node.kind === 'rule') this.focusByPath('field', path);
        else this.focusByPath('group-mode', path);
        this.emitChange();
    }

    private removeNode(path: number[]) {
        if (path.length === 0) return;
        const siblings = this.childrenAt(path.slice(0, -1));
        if (!siblings) return;
        siblings.splice(path[path.length - 1], 1);
        this.render();
        const addButton = Array.from(this.viewport.querySelectorAll<HTMLElement>('[data-query-add-rule]')).find(
            (element) => element.dataset.queryParentPath === pathKey(path.slice(0, -1)),
        );
        addButton?.focus();
        this.emitChange();
    }

    private openBranch(path: number[]) {
        this.branchPath = [...path];
        this.returnFocusPath = [...path];
        this.render();
        this.viewport.querySelector<HTMLElement>('[data-query-branch-back]')?.focus();
    }

    private focusAction(kind: 'rule' | 'group', parentPath: string) {
        const selector = kind === 'rule' ? '[data-query-add-rule]' : '[data-query-add-group]';
        const button = Array.from(this.root.querySelectorAll<HTMLElement>(selector)).find(
            (element) => element.dataset.queryParentPath === parentPath,
        );
        button?.focus();
    }

    private focusByPath(kind: 'field' | 'group-mode', path: number[]) {
        const selector = kind === 'field' ? '[data-query-field]' : '[data-query-group-mode]';
        const element = Array.from(this.viewport.querySelectorAll<HTMLElement>(selector)).find(
            (candidate) => candidate.dataset.queryPath === pathKey(path),
        );
        element?.focus();
    }

    private visibleBranchPath(path: number[]) {
        return path.slice(0, maxVisibleGroupDepth + 1);
    }

    private childrenAt(path: number[]): VisualNode[] | undefined {
        if (path.length === 0) return this.nodes;
        const node = this.getNode(path);
        return node?.kind === 'group' ? node.children : undefined;
    }

    private getNode(path: number[]): VisualNode | undefined {
        let current: VisualNode | undefined;
        for (const [depth, index] of path.entries()) {
            const siblings = depth === 0 ? this.nodes : current?.kind === 'group' ? current.children : undefined;
            if (!siblings) return undefined;
            current = siblings[index];
            if (!current) return undefined;
        }
        return current;
    }

    private findIncompleteTarget(nodes: VisualNode[], parentPath: number[]): IncompleteTarget | undefined {
        for (const [index, node] of nodes.entries()) {
            const path = [...parentPath, index];
            if (node.kind === 'group') {
                if (node.children.length === 0) return { kind: 'empty-group', path };
                const incomplete = this.findIncompleteTarget(node.children, path);
                if (incomplete) return incomplete;
            } else if (this.isIncomplete(node)) return { kind: 'rule', rule: node, path };
        }
        return undefined;
    }

    private isIncomplete(rule: VisualRule) {
        const definition = fieldsById[rule.field];
        if (!definition) return true;
        const operator = definition.operators.find((candidate) => candidate.id === rule.operator);
        if (!operator) return true;
        switch (operator.input) {
            case 'none':
                return false;
            case 'choice':
                return !operator.choices?.some(([value]) => value === rule.value);
            case 'date':
                return !this.validDate(rule.value);
            case 'range':
                return !this.validDate(rule.value) || !this.validDate(rule.end) || rule.value > rule.end;
            case 'number':
                return !/^[1-9]\d*$/.test(rule.value) || Number(rule.value) > 36500;
            case 'text':
                return !rule.value.trim();
        }
    }

    private missingControl(rule: VisualRule) {
        if (!fieldsById[rule.field]) return '[data-query-field]';
        const operator = operatorFor(rule);
        if (!operator) return '[data-query-operator]';
        if (operator.input === 'none') return '[data-query-operator]';
        if (operator.input === 'choice') return '[data-query-value]';
        if (operator.input === 'range') {
            if (!this.validDate(rule.value) || (this.validDate(rule.end) && rule.value > rule.end))
                return '[data-query-value]';
            if (!this.validDate(rule.end)) return '[data-query-end]';
        } else if (operator.input === 'date' && !this.validDate(rule.value)) return '[data-query-value]';
        else if (operator.input === 'number' && (!/^[1-9]\d*$/.test(rule.value) || Number(rule.value) > 36500))
            return '[data-query-value]';
        else if (operator.input === 'text' && !rule.value.trim()) return '[data-query-value]';
        return '[data-query-value]';
    }

    private validDate(value: string) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(value + 'T00:00:00Z');
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }

    private emitChange() {
        this.onChange(this.nodes.slice());
    }
}

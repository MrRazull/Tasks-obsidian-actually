import { type EventRef, Modal, Scope } from 'obsidian';
import type TasksPlugin from '../main';
import { State } from '../Obsidian/Cache';
import type { TasksFile } from '../Scripting/TasksFile';
import { TaskQueryBuilderFiles } from './TaskQueryBuilderFiles';
import {
    type Field,
    type Fields,
    calendarModes,
    calendarValue,
    choices,
    emptyFields,
    fieldError,
    queryMarkdown,
} from './TaskQueryBuilderModel';
import { describeGeneralDue, describeVisualConditions } from './TaskQueryVisualDescription';
import { TaskQueryVisualEditor } from './TaskQueryVisualEditor';
import { type VisualNode, readVisualQuery, validateVisualConditions } from './TaskQueryVisualModel';
import { exampleTitle, sampleVisualQuery, visualContext } from './TaskQueryVisualPreview';

let nextList = 0;
const quickLabels: Readonly<Record<string, string>> = {
    'not done': 'Незавершённые',
    done: 'Закрытые, включая отменённые',
    'due before today': 'Просрочено',
    'due before tomorrow': 'До конца дня, включая просроченные',
};
const displayCount = new Intl.NumberFormat('ru-RU');
const pluralForms = new Intl.PluralRules('ru');
type Control = HTMLSelectElement | HTMLInputElement;
type TextField = Exclude<Field, 'filePaths' | 'dynamicFile'>;
type DraftFilters = { values: Fields; conditions: VisualNode[] };

export class TaskQueryBuilderModal extends Modal {
    private readonly model: ReturnType<typeof readVisualQuery>;
    private readonly values: Fields;
    private conditions: VisualNode[];
    private readonly inputs = new Map<TextField, Control>();
    private files!: TaskQueryBuilderFiles;
    private visualEditor!: TaskQueryVisualEditor;
    private count!: HTMLElement;
    private examples!: HTMLElement;
    private toggleExamples!: HTMLButtonElement;
    private sampleNote!: HTMLElement;
    private stale!: HTMLElement;
    private context!: HTMLElement;
    private contextHint!: HTMLElement;
    private contextSummary!: HTMLElement;
    private contextKey?: string;
    private summary!: HTMLElement;
    private visualSummary!: HTMLElement;
    private calculate!: HTMLButtonElement;
    private jump!: HTMLButtonElement;
    private reset!: HTMLButtonElement;
    private resetUndo?: DraftFilters;
    private copy!: HTMLButtonElement;
    private copyHint!: HTMLElement;
    private copyStatus!: HTMLElement;
    private code!: HTMLElement;
    private error!: HTMLElement;
    private apply!: HTMLButtonElement;
    private timer?: number;
    private focusFrame?: number;
    private date!: HTMLInputElement;
    private dateRow!: HTMLElement;
    private sample!: HTMLElement;
    private cacheEvent?: EventRef;
    private saving = false;
    private checkedSource?: string;
    private readonly editing: boolean;

    constructor(
        private plugin: TasksPlugin,
        private file: TasksFile,
        initial: string | undefined,
        private save: (source: string) => Promise<void> | void,
        private readonly insertBelow = false,
    ) {
        super(plugin.app);
        this.editing = initial !== undefined;
        this.model = readVisualQuery(initial ?? 'not done');
        this.values = { ...this.model.values };
        this.conditions = this.model.conditions;
        this.modalEl.addClass('tasks-query-builder');
        this.shouldRestoreSelection = true;
        // Obsidian handles Escape before DOM keydown reaches a focused input.
        this.scope = new Scope(this.scope);
        this.scope.register([], 'Escape', (event) => {
            if (!event.isComposing && !this.files?.collapse() && !this.visualEditor?.collapseBranch?.()) this.close();
            return false;
        });
    }

    onOpen() {
        this.setTitle(this.editing ? 'Настроить список задач' : 'Список задач');
        const body = this.contentEl;
        const top = body.createDiv({ cls: 'tqb-top' });
        const destination = top.createSpan({
            text: (this.editing ? 'Список в заметке · ' : 'Вставка в заметку · ') + this.file.path,
        });
        destination.dataset.queryDestination = '';
        this.reset = top.createEl('button', {
            text: 'Очистить фильтры',
            attr: { type: 'button' },
        });
        this.reset.dataset.queryReset = '';
        this.reset.addEventListener('click', () => this.resetFilters());
        if (this.model.custom) {
            const notice = body.createDiv({ cls: 'tqb-manual-note' });
            notice.textContent = this.model.locked.size
                ? 'Некоторые правила заданы вручную. Они сохранятся, а их поля недоступны для правки.'
                : 'Дополнительные правила из исходного списка сохранятся. Их можно увидеть в тексте запроса.';
        }

        const layout = body.createDiv({ cls: 'tqb-layout' });
        const editor = layout.createDiv({ cls: 'tqb-editor' });
        const preview = layout.createDiv({ cls: 'tqb-preview-pane' });
        editor.createEl('h3', { text: 'Где искать', cls: 'tqb-heading' });
        this.files = new TaskQueryBuilderFiles(
            editor,
            this.plugin.app.vault,
            this.file.path,
            this.values.filePaths,
            this.model.locked.has('filePaths'),
            (paths, dynamic) => {
                this.values.filePaths = paths;
                this.values.dynamicFile = dynamic;
                this.schedule();
            },
            this.values.dynamicFile,
        );
        const conditionsHeading = editor.createEl('h3', { text: 'Какие задачи показать', cls: 'tqb-heading' });
        conditionsHeading.classList.add('tqb-conditions-heading');
        const grid = editor.createDiv({ cls: 'tqb-grid' });
        this.select(grid, 'status', 'Статус');
        this.select(grid, 'due', 'Общий срок');
        this.dateRow = this.label(grid, 'Дата');
        this.dateRow.classList.add('tqb-date');
        this.date = this.dateRow.createEl('input', {
            attr: { type: 'date', 'aria-label': 'Выберите дату', min: '0001-01-01', max: '9999-12-31' },
        });
        this.date.dataset.queryDate = '';
        this.date.value = calendarValue(this.values.due)?.date ?? '';
        this.date.disabled = this.model.locked.has('due');
        this.date.addEventListener('input', () => this.updateDue());
        this.visualEditor = new TaskQueryVisualEditor(editor, this.conditions, (nodes) => {
            this.conditions = nodes;
            this.schedule();
        });
        this.addOriginalFilters(editor);
        const settings = editor.createEl('details', { cls: 'tqb-display' });
        const summary = settings.createEl('summary', { text: 'Вид и порядок' });
        const options = settings.createDiv({ cls: 'tqb-grid' });
        this.select(options, 'sort', 'Сортировка');
        this.select(options, 'group', 'Группировка');
        const limit = options.createEl('label', { cls: 'tqb-limit' });
        limit.createSpan({ text: 'Показать не больше' });
        const input = limit.createEl('input', {
            attr: { type: 'number', step: '1', min: '1', placeholder: 'Без лимита', inputmode: 'numeric' },
        });
        this.connect(input, 'limit', 'Показать не больше');
        settings.open = !!(this.values.sort || this.values.group || this.values.limit);
        const describeOptions = () => {
            const labels = ['sort', 'group']
                .map((key) => this.inputs.get(key as TextField) as HTMLSelectElement)
                .filter((select) => select.value)
                .map((select) => select.selectedOptions[0].text);
            if (input.value) labels.push('До ' + input.value);
            summary.textContent =
                settings.open || !labels.length ? 'Вид и порядок' : 'Вид и порядок · ' + labels.join(' · ');
        };
        settings.addEventListener('toggle', describeOptions);
        this.reset.addEventListener('click', describeOptions);
        const previewHeader = preview.createDiv({ cls: 'tqb-preview-header' });
        const previewHeading = previewHeader.createEl('h3', {
            text: 'Предпросмотр',
            cls: 'tqb-heading',
            attr: { tabindex: '-1' },
        });
        const back = previewHeader.createEl('button', { text: 'К условиям', attr: { type: 'button' } });
        back.dataset.queryBack = '';
        back.addEventListener('click', () => {
            this.inputs.get('status')!.focus({ preventScroll: true });
            conditionsHeading.scrollIntoView?.({ block: 'start' });
        });
        this.summary = preview.createDiv({ cls: 'tqb-summary' });
        this.summary.dataset.querySummary = '';
        this.visualSummary = preview.createDiv({ cls: 'tqb-rule-summary' });
        this.visualSummary.hidden = true;
        this.visualSummary.dataset.queryVisualSummary = '';
        this.contextHint = preview.createDiv({ cls: 'tqb-context-hint' });
        this.contextHint.dataset.queryContextHint = '';
        const contextDetails = preview.createEl('details', { cls: 'tqb-active-rules' });
        contextDetails.hidden = true;
        this.contextSummary = contextDetails.createEl('summary', { text: 'Откуда взялись эти фильтры' });
        this.contextSummary.dataset.queryContext = '';
        this.context = contextDetails.createDiv({ cls: 'tqb-context' });
        this.sample = preview.createDiv({
            cls: 'tqb-sample',
            attr: { tabindex: '-1', 'aria-label': 'Предпросмотр запроса' },
        });
        this.stale = this.sample.createDiv({ cls: 'tqb-stale', text: 'Обновляется · показан предыдущий результат' });
        this.stale.hidden = true;
        this.count = this.sample.createDiv({
            cls: 'tqb-count',
            attr: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
        });
        this.count.dataset.queryCount = '';
        this.sampleNote = this.sample.createDiv({ cls: 'tqb-note' });
        this.sampleNote.dataset.querySampleNote = '';
        this.examples = this.sample.createEl('ul');
        this.toggleExamples = this.sample.createEl('button', { attr: { type: 'button' } });
        this.toggleExamples.dataset.queryExamples = '';
        this.toggleExamples.hidden = true;
        this.toggleExamples.addEventListener('click', () => {
            if (this.checkedSource === undefined) return;
            const showingDistinct = this.toggleExamples.dataset.mode === 'distinct';
            this.check(this.checkedSource, '', false, showingDistinct ? true : 'distinct-titles');
        });
        this.calculate = this.sample.createEl('button', { text: 'Рассчитать предпросмотр', attr: { type: 'button' } });
        this.calculate.hidden = true;
        this.calculate.dataset.queryCalculate = '';
        this.calculate.addEventListener('click', () => {
            const draft = this.draft();
            if (!draft.problem) this.check(draft.source, '', false, true);
        });
        const more = preview.createEl('details', { cls: 'tqb-markdown' });
        more.createEl('summary', { text: 'Текст запроса' });
        this.code = more.createEl('pre', { attr: { tabindex: '0' } });
        this.code.dataset.queryPreview = '';
        this.copyHint = more.createDiv({ cls: 'tqb-note' });
        this.copy = more.createEl('button', { text: 'Скопировать блок', attr: { type: 'button' } });
        this.copy.dataset.queryCopy = '';
        this.copy.addEventListener('click', () => void this.copyQuery());
        this.copyStatus = more.createDiv({ cls: 'tqb-note', attr: { role: 'status' } });
        this.error = body.createDiv({ cls: 'tqb-error', attr: { role: 'alert' } });
        this.error.id = 'tasks-query-problem-' + ++nextList;
        const actions = body.createDiv({ cls: 'tqb-actions' });
        this.jump = actions.createEl('button', { text: 'К предпросмотру', attr: { type: 'button' } });
        this.jump.classList.add('tqb-jump');
        this.jump.dataset.queryJump = '';
        this.jump.addEventListener('click', () => {
            previewHeading.focus({ preventScroll: true });
            previewHeading.scrollIntoView?.({ block: 'start' });
        });
        const cancel = actions.createEl('button', {
            text: 'Отмена',
            attr: { type: 'button' },
        });
        cancel.dataset.queryCancel = '';
        cancel.addEventListener('click', () => this.close());
        this.apply = actions.createEl('button', {
            text: this.editing ? 'Сохранить список' : this.insertBelow ? 'Вставить список ниже' : 'Вставить список',
            cls: 'mod-cta',
            attr: { type: 'button', 'aria-keyshortcuts': 'Control+Enter Meta+Enter' },
        });
        this.apply.dataset.queryApply = '';
        this.apply.addEventListener('click', () => void this.commit());
        this.scope.register(['Mod'], 'Enter', (e) => {
            if (!e.isComposing && !e.repeat) void this.commit();
            return false;
        });
        // @ts-expect-error Tasks publishes this custom workspace event.
        this.cacheEvent = this.plugin.app.workspace.on('obsidian-tasks-plugin:cache-update', () => {
            if (!this.saving) this.schedule(true);
        });
        this.schedule();
        const firstControl = this.editing ? this.inputs.get('status')! : this.files.toggle;
        this.focusFrame = window.requestAnimationFrame(() => firstControl.focus());
    }

    private label(grid: HTMLElement, text: string) {
        const label = grid.createEl('label');
        label.createSpan({ text });
        return label;
    }

    private addOriginalFilters(editor: HTMLElement) {
        const fields = ['description', 'priority', 'path', 'tag'] as const;
        if (!fields.some((key) => this.values[key] || this.model.locked.has(key))) return;
        const filters = editor.createEl('details', { cls: 'tqb-display' });
        filters.open = true;
        filters.createEl('summary', { text: 'Другие фильтры из этого списка' });
        const grid = filters.createDiv({ cls: 'tqb-grid' });
        const description = this.label(grid, 'Текст задачи содержит').createEl('input', {
            attr: { type: 'text', placeholder: 'Например, отчёт', autocomplete: 'off' },
        });
        this.connect(description, 'description', 'Текст задачи содержит');
        this.select(grid, 'priority', 'Приоритет');
        this.text(grid, 'path', 'Путь к файлу содержит', 'Любой путь');
        this.text(grid, 'tag', 'Тег содержит', 'Любой тег');
    }

    private resetFilters() {
        const restore = this.resetUndo;
        const draft = restore ?? { values: emptyFields, conditions: [] };
        this.resetUndo = restore ? undefined : { values: { ...this.values }, conditions: this.conditions };
        this.reset.textContent = restore ? 'Очистить фильтры' : 'Отменить очистку';
        for (const [key, input] of this.inputs) {
            if (this.model.locked.has(key)) continue;
            const value = draft.values[key];
            this.values[key] = value;
            input.value = key === 'due' ? (calendarValue(value)?.mode ?? value) : value;
        }
        if (!this.model.locked.has('due')) this.date.value = calendarValue(this.values.due)?.date ?? '';
        if (!this.model.locked.has('filePaths')) {
            this.values.filePaths = draft.values.filePaths.slice();
            this.values.dynamicFile = draft.values.dynamicFile;
            this.files.reset(this.values.filePaths, this.values.dynamicFile);
        }
        this.conditions = draft.conditions;
        this.visualEditor.reset(this.conditions);
        this.schedule(true);
    }

    private select(grid: HTMLElement, key: keyof typeof choices, label: string) {
        const input = this.label(grid, label).createEl('select', { cls: 'dropdown' });
        const options = key === 'due' ? [...choices.due, ...calendarModes] : choices[key];
        for (const [value, text] of options) {
            const option = input.createEl('option');
            option.textContent = quickLabels[value] ?? text;
            option.value = value;
        }
        this.connect(input, key, label);
    }

    private updateDue() {
        const mode = this.inputs.get('due')!.value;
        this.values.due =
            calendarModes.some(([key]) => mode === key) && this.date.value ? mode + ' ' + this.date.value : mode;
        this.schedule();
    }

    private text(grid: HTMLElement, key: 'path' | 'tag', label: string, placeholder: string) {
        const container = this.label(grid, label);
        const id = 'tasks-query-values-' + ++nextList;
        const input = container.createEl('input', {
            attr: { type: 'text', placeholder, list: id, autocomplete: 'off', spellcheck: 'false' },
        });
        const datalist = container.createEl('datalist', { attr: { id } });
        // Collect only indexed task values. No file reads and no vault walk.
        let values: string[] | undefined;
        const suggest = () => {
            if (!values) {
                const unique = new Set<string>();
                for (const task of this.plugin.getTasks()) {
                    if (key === 'tag') for (const tag of task.tags) unique.add(tag);
                    else {
                        const end = task.path.lastIndexOf('/');
                        if (end >= 0) unique.add(task.path.slice(0, end + 1));
                    }
                }
                values = [...unique].sort();
            }
            const query = input.value.toLowerCase();
            datalist.empty();
            for (const item of values) {
                if (!item.toLowerCase().includes(query)) continue;
                datalist.createEl('option').value = item;
                if (datalist.childElementCount >= 50) break;
            }
        };
        input.addEventListener('focus', suggest);
        input.addEventListener('input', suggest);
        this.connect(input, key, label);
    }

    private connect(input: Control, key: TextField, label: string) {
        this.inputs.set(key, input);
        input.value = key === 'due' ? (calendarValue(this.values.due)?.mode ?? this.values.due) : this.values[key];
        input.disabled = this.model.locked.has(key);
        if (input.disabled) {
            input.title = 'Задано вручную в тексте запроса';
            if (input.tagName === 'SELECT') {
                const option = input.createEl('option');
                option.textContent = 'Задано в запросе';
                option.value = 'custom';
                option.selected = true;
            } else {
                input.value = '';
                input.setAttribute('placeholder', 'В запросе');
            }
        }
        input.dataset.queryField = key;
        input.setAttribute('aria-label', label);
        const changed = () => {
            if (key === 'due') return this.updateDue();
            this.values[key] = input.value;
            this.schedule();
        };
        input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', changed);
    }

    private schedule(keepResetUndo = false) {
        if (this.resetUndo && !keepResetUndo) {
            this.resetUndo = undefined;
            this.reset.textContent = 'Очистить фильтры';
        }
        window.clearTimeout(this.timer);
        this.dateRow.hidden = !calendarModes.some(([key]) => this.inputs.get('due')!.value === key);
        this.date.required = !this.dateRow.hidden;
        this.checkedSource = undefined;
        this.code.textContent = '';
        this.copy.disabled = true;
        this.copyStatus.textContent = '';
        this.error.textContent = '';
        if (this.error.parentElement !== this.contentEl) this.apply.parentElement!.before(this.error);
        this.sample.setAttribute('aria-busy', 'true');
        this.toggleExamples.hidden = true;
        this.stale.hidden = !this.count.textContent || this.count.textContent === 'Подбираю задачи…';
        if (!this.count.textContent) {
            this.count.textContent = 'Подбираю задачи…';
        }
        this.jump.textContent = 'Предпросмотр обновляется…';
        this.calculate.hidden = true;
        for (const input of [...this.inputs.values(), this.date]) {
            input.removeAttribute('aria-invalid');
            input.removeAttribute('aria-describedby');
        }
        this.files.toggle.removeAttribute('aria-invalid');
        this.timer = window.setTimeout(() => {
            const draft = this.draft();
            this.check(draft.source, draft.problem);
        }, 220);
    }

    private draft() {
        const problem = validateVisualConditions(this.conditions);
        if (problem) return { source: '', problem };
        try {
            return { source: this.model.write(this.values, this.conditions), problem: '' };
        } catch (error) {
            return { source: '', problem: error instanceof Error ? error.message : 'Проверьте условия запроса.' };
        }
    }

    private updateSummary(visualProblem: string) {
        const fileCount = this.values.filePaths.length;
        const place = this.model.locked.has('filePaths')
            ? 'Место поиска задано вручную'
            : this.values.dynamicFile
              ? 'Из заметки со списком'
              : fileCount === 0
                ? 'Во всех заметках'
                : fileCount === 1
                  ? 'В одной заметке'
                  : 'В ' + displayCount.format(fileCount) + ' заметках';
        const status = (this.inputs.get('status') as HTMLSelectElement).selectedOptions[0]?.textContent;
        const due = this.inputs.get('due') as HTMLSelectElement;
        due.options[0].textContent = this.conditions.length ? 'Без общего ограничения' : 'Любой срок';
        const selectedDue = due.selectedOptions[0]?.textContent ?? '';
        const dueSummary = due.disabled
            ? selectedDue
            : this.values.due
              ? describeGeneralDue(this.values.due, selectedDue)
              : '';
        const filters = [place, status, dueSummary];
        if (this.values.description || this.values.priority || this.values.path || this.values.tag)
            filters.push('Действуют фильтры из прежнего списка');
        this.summary.textContent = filters.filter(Boolean).join(' · ');
        if (this.values.dynamicFile && !this.model.locked.has('filePaths')) {
            const origin = this.summary.createDiv({ cls: 'tqb-file-origin' });
            origin.createSpan({ text: 'Сейчас · ' });
            origin.createSpan({ text: this.file.path }).dataset.queryFileDynamicPath = '';
        }
        this.visualSummary.empty();
        this.visualSummary.hidden = !!visualProblem || !this.conditions.length;
        if (this.visualSummary.hidden) return;
        const { include, exclude } = describeVisualConditions(this.conditions);
        const add = (label: string, text: string, cls: string) => {
            if (!text) return;
            const row = this.visualSummary.createDiv({ cls });
            row.createEl('strong').textContent = label;
            row.createEl('p').textContent = text;
        };
        add('Условия списка', include, 'tqb-include');
        add('Исключить из всего списка', exclude, 'tqb-exclude');
    }

    private updateContext(source: string) {
        const { globalFilter, globalSource, noteSource, ignoresGlobal } = visualContext(source, this.file);
        const key = JSON.stringify([globalFilter, globalSource, noteSource, ignoresGlobal, this.values.dynamicFile]);
        if (key === this.contextKey) return;
        this.contextKey = key;
        const active: string[] = [];
        if (noteSource) {
            const tag = /^tags? includes?\s+(#[^\s]+)$/i.exec(noteSource.trim())?.[1];
            active.push(
                tag
                    ? 'Из свойств заметки применяется фильтр по тегу ' + tag + '.'
                    : 'Учитываются дополнительные фильтры из свойств заметки.',
            );
        }
        if (globalSource && !ignoresGlobal) active.push('Учитываются общие условия Tasks.');
        if (globalFilter) active.push('Глобальный фильтр Tasks ограничивает поиск.');
        this.contextHint.textContent = active.join(' ');
        this.contextSummary.closest('details')!.hidden = active.length === 0;
        this.context.empty();
        const origin = (label: string, text: string) => {
            this.context.createEl('strong').textContent = label;
            this.context.createEl('pre').textContent = text;
        };
        if (noteSource) origin('Свойства заметки', noteSource);
        if (globalSource) origin(ignoresGlobal ? 'Общий запрос пропущен' : 'Общий запрос', globalSource);
        if (globalFilter) origin('Общий фильтр ограничивает индекс задач', globalFilter);
        this.copyHint.textContent = noteSource
            ? 'Копируется текст блока. Свойства заметки «' + this.file.path + '» действуют отдельно.'
            : 'Общие настройки Tasks применяются при выполнении блока.';
        if (this.values.dynamicFile)
            this.copyHint.textContent += ' Список будет искать задачи в заметке, куда вы его вставите.';
    }

    private async copyQuery() {
        if (this.copy.disabled || this.checkedSource === undefined) return;
        try {
            await navigator.clipboard.writeText(this.code.textContent ?? '');
            this.copyStatus.textContent = 'Блок Tasks скопирован.';
        } catch {
            const doc = this.code.ownerDocument;
            const selection = doc.getSelection();
            if (selection) {
                const range = doc.createRange();
                range.selectNodeContents(this.code);
                this.code.focus();
                selection.removeAllRanges();
                selection.addRange(range);
            }
            this.copyStatus.textContent = 'Нажмите Ctrl+C или ⌘+C, чтобы скопировать блок.';
        }
    }

    private check(source: string, visualProblem = '', submitting = false, full: boolean | 'distinct-titles' = false) {
        window.clearTimeout(this.timer);
        this.sample.removeAttribute('aria-busy');
        this.stale.hidden = true;
        this.sampleNote.textContent = '';
        this.toggleExamples.hidden = true;
        this.calculate.hidden = true;
        this.jump.textContent = 'К предпросмотру';
        this.updateSummary(visualProblem);
        const problem =
            visualProblem ||
            fieldError(this.values, this.file.path) ||
            (!this.dateRow.hidden && !this.date.validity.valid ? 'Выберите дату в календаре.' : '') ||
            (!this.inputs.get('limit')!.validity.valid ? 'Проверьте лимит задач.' : '');
        this.examples.empty();
        try {
            if (problem) throw new Error(problem);
            this.code.textContent = queryMarkdown(source);
            this.updateContext(source);
            if (this.plugin.getState() !== State.Warm) {
                this.count.textContent = 'Задачи ещё загружаются…';
                return false;
            }
            const result = sampleVisualQuery(this.plugin.getTasks(), source, this.file, full);
            this.checkedSource = source;
            this.copy.disabled = false;
            if ('reason' in result) {
                this.count.textContent = result.mode === 'deferred' ? 'Готово к расчёту' : 'Предпросмотр недоступен';
                this.sampleNote.textContent = result.reason;
                this.calculate.textContent = 'Рассчитать предпросмотр';
                this.calculate.hidden = result.mode !== 'deferred';
                return true;
            }
            const { count, total, examples } = result;
            const partial = result.mode === 'filter-only';
            const shown = partial ? total : count;
            const displayShown = displayCount.format(shown);
            const plural = pluralForms.select(shown);
            const tasks = plural === 'one' ? 'задача' : plural === 'few' ? 'задачи' : 'задач';
            const matches = plural === 'one' ? 'совпадение' : plural === 'few' ? 'совпадения' : 'совпадений';
            this.count.empty();
            this.count.createSpan({ cls: 'tqb-count-value' }).textContent = displayShown;
            this.count.createSpan({ cls: 'tqb-count-label' }).textContent =
                ' ' + (partial ? matches : tasks + ' в списке');
            if (partial || count < total) {
                this.count.createDiv({ cls: 'tqb-count-phase' }).textContent = partial
                    ? 'До группировки и лимитов'
                    : 'Из ' + displayCount.format(total) + ' совпадений';
            }
            this.jump.textContent = partial
                ? displayShown + ' до группировки и лимитов'
                : 'Предпросмотр · ' + displayShown + ' ' + tasks;
            this.calculate.textContent = 'Посчитать итог';
            this.calculate.hidden = result.mode !== 'filter-only';
            if (!count) this.sampleNote.textContent = 'Подходящих задач пока нет. Проверьте область поиска и условия.';
            else if (count > examples.length) this.sampleNote.textContent = 'Показано примеров · ' + examples.length;
            const distinct = full === 'distinct-titles';
            const repeats = count > examples.length && new Set(examples.map(exampleTitle)).size < examples.length;
            if (!partial && (distinct || repeats)) {
                this.toggleExamples.hidden = false;
                this.toggleExamples.dataset.mode = distinct ? 'distinct' : 'first';
                this.toggleExamples.textContent = distinct ? 'Вернуть первые примеры' : 'Показать разные названия';
                if (distinct) this.sampleNote.textContent = 'По одному примеру на название. Сам список не изменился.';
            }
            for (const task of examples) {
                const row = this.examples.createEl('li');
                const title = exampleTitle(task);
                row.createSpan({ text: title, attr: { title } });
                const line = task.taskLocation.sourceLineNumber;
                const location = [
                    task.path.replace(/\.md$/i, ''),
                    line >= 0 ? 'стр. ' + (line + 1) : '',
                    task.heading?.trim(),
                ];
                row.createEl('small').textContent = location.filter(Boolean).join(' · ');
            }
            this.error.textContent = '';
            this.checkedSource = source;
            return true;
        } catch (error) {
            this.checkedSource = undefined;
            this.copy.disabled = true;
            this.count.textContent = visualProblem ? 'Заполните условие' : 'Проверьте фильтры';
            if (visualProblem) this.sampleNote.textContent = visualProblem;
            this.error.textContent =
                problem || 'Проверьте текст запроса. ' + (error instanceof Error ? error.message : String(error));
            if (visualProblem) {
                if (submitting && !this.visualEditor.focusIncomplete?.())
                    this.error.scrollIntoView?.({ block: 'nearest' });
                return false;
            }
            if (
                problem &&
                fieldError(
                    { ...emptyFields, filePaths: this.values.filePaths, dynamicFile: this.values.dynamicFile },
                    this.file.path,
                )
            ) {
                this.files.toggle.setAttribute('aria-invalid', 'true');
                this.files.toggle.closest('.tqb-files')?.after(this.error);
                if (submitting) {
                    this.files.toggle.focus();
                    this.error.scrollIntoView?.({ block: 'nearest' });
                }
                return false;
            }
            const invalid =
                [this.date, ...this.inputs.values()].find((input) => !input.disabled && !input.validity.valid) ??
                this.inputs.get(
                    (['description', 'path', 'tag', 'limit'] as TextField[]).find((key) =>
                        fieldError({ ...emptyFields, [key]: this.values[key] }),
                    ) ?? 'limit',
                );
            if (problem && invalid) {
                invalid.closest('label')?.after(this.error);
                invalid.setAttribute('aria-invalid', 'true');
                invalid.setAttribute('aria-describedby', this.error.id);
                if (submitting) {
                    const section = invalid.closest('details');
                    if (section) section.open = true;
                    invalid.focus();
                    this.error.scrollIntoView?.({ block: 'nearest' });
                }
            } else if (submitting) this.error.scrollIntoView?.({ block: 'nearest' });
            return false;
        }
    }

    private async commit() {
        if (this.saving) return;
        const { source, problem } = this.draft();
        if ((problem || this.checkedSource !== source) && !this.check(source, problem, true)) return;
        this.saving = true;
        this.apply.disabled = true;
        try {
            await this.save(source);
            this.saving = false;
            this.close();
        } catch (error) {
            this.saving = false;
            this.apply.disabled = false;
            this.error.textContent =
                error instanceof Error ? error.message : 'Не удалось сохранить запрос. Проверьте заметку.';
            this.error.scrollIntoView?.({ block: 'nearest' });
        }
    }

    close() {
        if (!this.saving) super.close();
    }

    onClose() {
        window.clearTimeout(this.timer);
        if (this.focusFrame !== undefined) window.cancelAnimationFrame(this.focusFrame);
        this.files?.dispose();
        this.visualEditor?.dispose?.();
        if (this.cacheEvent) this.plugin.app.workspace.offref(this.cacheEvent);
        this.cacheEvent = undefined;
        this.inputs.clear();
        this.resetUndo = undefined;
        this.contentEl.empty();
    }
}

import type { Command, Editor, MarkdownFileInfo } from 'obsidian';
import moment from 'moment';
import type TasksPlugin from '../../src/main';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { TaskQueryBuilderModal } from '../../src/ui/TaskQueryBuilderModal';
import { addBuilderToResults, registerTaskQueryBuilder } from '../../src/ui/TaskQueryBuilder';

window.moment = moment;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});

function fixture(markdown = 'Title\n', line = 1) {
    const file = { path: 'Page.md', extension: 'md' };
    const editor = { getValue: vi.fn(() => markdown), getCursor: () => ({ line, ch: 0 }), replaceRange: vi.fn() };
    const tasks = [new TaskBuilder().description('Read a book').path('Reading/Plan.md').tags(['#week']).build()];
    const mock = {
        getState: () => 'Warm',
        getTasks: vi.fn(() => tasks),
        app: {
            workspace: {
                on: vi.fn(),
                offref: vi.fn(),
                activeEditor: { file, editor },
                getActiveViewOfType: () => ({ file, editor, getMode: () => 'source' }),
            },
            metadataCache: { getFileCache: () => ({}) },
        },
        addCommand: vi.fn(),
        registerEvent: vi.fn(),
    };
    const plugin = mock as unknown as TasksPlugin;
    registerTaskQueryBuilder(plugin);
    const command = mock.addCommand.mock.calls[0][0] as Command;
    const opened: TaskQueryBuilderModal[] = [];
    vi.spyOn(TaskQueryBuilderModal.prototype, 'open').mockImplementation(function (this: TaskQueryBuilderModal) {
        opened.push(this);
        this.onOpen();
    });
    const invoke = () => {
        command.editorCallback!(editor as unknown as Editor, { file } as MarkdownFileInfo);
        return opened[opened.length - 1];
    };
    return { invoke, editor, file, mock, plugin, modal: () => opened[opened.length - 1] };
}
function field(modal: TaskQueryBuilderModal, key: string) {
    return modal.contentEl.querySelector<HTMLInputElement>('[data-query-field="' + key + '"]')!;
}
function choose(modal: TaskQueryBuilderModal, key: string, value: string) {
    const control = field(modal, key);
    control.value = value;
    control.dispatchEvent(new Event('change'));
}
function button(modal: TaskQueryBuilderModal, selector: string) {
    return modal.contentEl.querySelector<HTMLButtonElement>(selector)!;
}
function apply(modal: TaskQueryBuilderModal) {
    button(modal, '[data-query-apply]').click();
}

it('opens on a blank line and inserts exactly one block, including pending fields', () => {
    const { invoke, editor } = fixture();
    const modal = invoke();
    expect(modal.contentEl.querySelector('details')!.open).toBe(false);
    expect(field(modal, 'tag')).toBeNull();
    choose(modal, 'due', 'due today');
    apply(modal);
    expect(editor.replaceRange).toHaveBeenCalledTimes(1);
    expect(editor.replaceRange).toHaveBeenCalledWith('```tasks\nnot done\ndue today\n```\n', {
        line: 1,
        ch: 0,
    });
});

it('applies only the last debounced change and suggests paths from tasks in memory', () => {
    const { mock, invoke } = fixture('~~~tasks\nnot done\npath includes Reading/\n~~~', 1);
    const modal = invoke();
    for (const due of ['due today', 'due before today', '']) choose(modal, 'due', due);
    expect(mock.getTasks).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(mock.getTasks).toHaveBeenCalledTimes(1);
    expect(modal.contentEl.querySelector('[data-query-count]')!.textContent).toContain('1');
    expect(modal.contentEl.textContent).toContain('Read a book');
    for (const [key, value] of [
        ['path', 'Reading/'],
        ['tag', '#week'],
    ]) {
        const input = field(modal, key);
        input.dispatchEvent(new Event('focus'));
        expect(input.parentElement!.querySelector('option')!.value).toBe(value);
    }
});

it('changes the due filter without replacing the selected status', () => {
    const { invoke, editor } = fixture();
    const modal = invoke();
    const status = field(modal, 'status');
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    choose(modal, 'due', 'due today');
    expect(status.value).toBe('done');
    apply(modal);
    expect(editor.replaceRange.mock.calls[0][0]).toContain('done\ndue today');
});

it('shows inherited rules while keeping them outside the copied block', () => {
    const { plugin } = fixture();
    const file = new TasksFile('Meetings/Page.md');
    vi.spyOn(file, 'hasProperty').mockImplementation((name) => name === 'TQ_extra_instructions');
    vi.spyOn(file, 'property').mockImplementation((name) =>
        name === 'TQ_extra_instructions' ? 'tags include #week' : undefined,
    );
    const modal = new TaskQueryBuilderModal(plugin, file, undefined, vi.fn());
    modal.onOpen();
    vi.advanceTimersByTime(250);

    expect(modal.contentEl.querySelector('[data-query-context-hint]')!.textContent).toContain('свойств заметки');
    expect(modal.contentEl.querySelector('[data-query-context-hint]')!.textContent).toContain('#week');
    expect(modal.contentEl.querySelector('.tqb-context')!.textContent).toContain('tags include #week');
    expect(modal.contentEl.querySelector('[data-query-destination]')!.textContent).toContain('Meetings/Page.md');
    expect(modal.contentEl.querySelector('[data-query-preview]')!.textContent).toBe('```tasks\nnot done\n```');
    expect(modal.contentEl.querySelector('.tqb-markdown .tqb-note')!.textContent).toContain('действуют отдельно');
});

it('shows actual calendar-week dates and restores the edited draft after clearing filters', () => {
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    const { invoke, editor } = fixture('~~~tasks\nnot done\n(due next week) OR (priority is high)\n~~~', 1);
    const modal = invoke();
    choose(modal, 'due', 'due this week');
    vi.advanceTimersByTime(250);
    const summary = modal.contentEl.querySelector('[data-query-summary]')!;
    expect(summary.textContent).toContain('Во всех заметках · Незавершённые · Срок 7–13 декабря 2026');
    const reset = button(modal, '[data-query-reset]');
    reset.click();
    expect(reset.textContent).toBe('Отменить очистку');
    expect(field(modal, 'due').value).toBe('');
    expect(modal.contentEl.querySelector('[data-query-group]')).toBeNull();
    reset.click();
    expect(field(modal, 'due').value).toBe('due this week');
    expect(modal.contentEl.querySelector('[data-query-group]')).not.toBeNull();
    apply(modal);
    expect(editor.replaceRange.mock.calls[0][0]).toContain('(due next week) OR (priority is high)');
    expect(editor.replaceRange.mock.calls[0][0]).toContain('due this week');
});

it('preserves custom instructions when changing an existing block, without touching its fences', () => {
    const { invoke, editor } = fixture('Before\n```tasks\nnot done\nhide edit button\n```\nAfter', 2);
    const modal = invoke();
    choose(modal, 'due', 'due before today');
    apply(modal);
    expect(editor.replaceRange).toHaveBeenCalledWith(
        'not done\nhide edit button\ndue before today\n',
        { line: 2, ch: 0 },
        { line: 4, ch: 0 },
    );
});

it('keeps the draft and refuses to overwrite a changed document', () => {
    const { invoke, editor } = fixture();
    const modal = invoke();
    editor.getValue.mockReturnValue('Updated');
    apply(modal);
    expect(editor.replaceRange).not.toHaveBeenCalled();
    expect(modal.contentEl.textContent).toContain('изменилась');
});

it('leaves no scheduled work after cancelling', () => {
    const { invoke, editor, mock } = fixture();
    const modal = invoke();
    vi.spyOn(modal, 'close').mockImplementation(() => modal.onClose());
    button(modal, '[data-query-cancel]').click();
    vi.advanceTimersByTime(500);
    expect(mock.getTasks).not.toHaveBeenCalled();
    expect(editor.replaceRange).not.toHaveBeenCalled();
});

it('refuses an invalid limit and keeps the preview available', () => {
    const { plugin } = fixture();
    const save = vi.fn();
    const modal = new TaskQueryBuilderModal(plugin, new TasksFile('Page.md'), undefined, save);
    modal.onOpen();
    field(modal, 'limit').value = '0';
    field(modal, 'limit').dispatchEvent(new Event('input'));
    apply(modal);
    expect(save).not.toHaveBeenCalled();
    expect(field(modal, 'limit').getAttribute('aria-invalid')).toBe('true');
    expect(modal.contentEl.querySelector('.tqb-error')!.textContent).toContain('целое');
});

it('offers a date and allows editing the original description and priority filters', () => {
    const { invoke, editor } = fixture('~~~tasks\nnot done\ndescription includes report\n~~~', 1);
    const modal = invoke();
    const date = modal.contentEl.querySelector<HTMLInputElement>('[data-query-date]')!;
    const due = field(modal, 'due');
    due.value = 'due on or before';
    due.dispatchEvent(new Event('change'));
    apply(modal);
    expect(editor.replaceRange).not.toHaveBeenCalled();
    expect(date.getAttribute('aria-invalid')).toBe('true');
    date.value = '2026-12-20';
    date.dispatchEvent(new Event('input'));
    field(modal, 'priority').value = 'priority above medium';
    field(modal, 'priority').dispatchEvent(new Event('change'));
    field(modal, 'description').value = 'book';
    field(modal, 'description').dispatchEvent(new Event('input'));
    apply(modal);
    expect(editor.replaceRange.mock.calls[0][0]).toContain('description includes book');
    expect(editor.replaceRange.mock.calls[0][0]).toContain('due on or before 2026-12-20');
    expect(editor.replaceRange.mock.calls[0][0]).toContain('priority above medium');
});

it('keeps expressions outside the preview, including on submit, and preserves them on reset', () => {
    const { invoke, editor } = fixture('~~~tasks\nnot done\npreset external\n~~~', 1);
    const modal = invoke();
    button(modal, '[data-query-reset]').click();
    vi.advanceTimersByTime(250);
    expect(modal.contentEl.querySelector('[data-query-count]')!.textContent).toContain('Предпросмотр недоступен');
    expect(modal.contentEl.querySelector('[data-query-sample-note]')!.textContent).toBeTruthy();
    apply(modal);
    expect(editor.replaceRange.mock.calls[0][0]).toBe('preset external\n');
});

it('waits for the index without polling, then disconnects on close', () => {
    const { invoke, mock } = fixture();
    const token = {};
    mock.app.workspace.on.mockReturnValue(token);
    vi.spyOn(mock, 'getState').mockReturnValueOnce('Initializing');
    const modal = invoke();
    vi.advanceTimersByTime(3000);
    expect(mock.getTasks).not.toHaveBeenCalled();
    const update = mock.app.workspace.on.mock.calls.find(([key]) => key === 'obsidian-tasks-plugin:cache-update')![1];
    update();
    vi.advanceTimersByTime(250);
    expect(mock.getTasks).toHaveBeenCalledOnce();
    modal.onClose();
    expect(mock.app.workspace.offref).toHaveBeenCalledWith(token);
});

it('does not silently edit or clear a repeated limit', () => {
    const { invoke, editor } = fixture('~~~tasks\nnot done\nlimit 4\nlimit to 1\n~~~', 1);
    const modal = invoke();
    expect(field(modal, 'limit').disabled).toBe(true);
    button(modal, '[data-query-reset]').click();
    apply(modal);
    expect(editor.replaceRange.mock.calls[0][0]).toBe('limit 4\nlimit to 1\n');
});

it('edits the intended result, even if an equal block also appears elsewhere', () => {
    const { plugin, editor, file, modal } = fixture('```tasks\nnot done\n```\n```tasks\nnot done\n```', 1);
    const markdown = document.body.createDiv({ cls: 'workspace-leaf-content' });
    markdown.dataset.type = 'markdown';
    const content = markdown.createDiv();
    content.createDiv({ cls: 'plugin-tasks-toolbar' });
    addBuilderToResults(plugin, content, file.path, 'not done', () => 3);
    content.querySelector<HTMLButtonElement>('[data-query-builder-open]')!.click();
    choose(modal(), 'due', 'due this week');
    apply(modal());
    expect(editor.replaceRange).toHaveBeenCalledWith(
        'not done\ndue this week\n',
        { line: 4, ch: 0 },
        { line: 5, ch: 0 },
    );
});

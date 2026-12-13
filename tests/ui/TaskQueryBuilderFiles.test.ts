import moment from 'moment';
import type TasksPlugin from '../../src/main';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { matchNotePaths } from '../../src/ui/TaskQueryBuilderFiles';
import { TaskQueryBuilderModal } from '../../src/ui/TaskQueryBuilderModal';
import { readQuery } from '../../src/ui/TaskQueryBuilderModel';

window.moment = moment;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.replaceChildren();
});

const paths = ['Встречи/Отчёт.md', 'Бюджет/Отчёт.md', 'Мой список.md', 'Без задач/Другое.md'];

function open(initial?: string, files = paths) {
    const tasks = paths.slice(0, 3).map((path, i) =>
        new TaskBuilder()
            .description('Пример ' + i)
            .path(path)
            .build(),
    );
    const plugin = {
        app: {
            vault: { getMarkdownFiles: vi.fn(() => files.map((path) => ({ path }))) },
            workspace: { on: vi.fn(), offref: vi.fn() },
        },
        getState: () => 'Warm',
        getTasks: vi.fn(() => tasks),
    };
    const save = vi.fn();
    const modal = new TaskQueryBuilderModal(plugin as unknown as TasksPlugin, new TasksFile(paths[2]), initial, save);
    document.body.append(modal.contentEl);
    modal.onOpen();
    const get = (name: string) => modal.contentEl.querySelector<HTMLButtonElement>('[data-query-' + name + ']')!;
    const search = modal.contentEl.querySelector<HTMLInputElement>('[data-query-file-search]')!;
    const type = (query: string) => {
        search.value = query;
        search.dispatchEvent(new Event('input'));
    };
    const key = (key: string) =>
        search.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const chips = () =>
        Array.from(
            modal.contentEl.querySelectorAll<HTMLElement>('[data-query-file-chip]'),
            (el) => el.dataset.queryFileChip,
        );
    return { modal, plugin, save, get, search, type, key, chips, inventory: plugin.app.vault.getMarkdownFiles };
}

it('does not enumerate a vault before the picker opens or rerun a query for each search', () => {
    const { plugin, get, inventory, type, modal } = open();
    vi.advanceTimersByTime(250);
    expect(inventory).not.toHaveBeenCalled();
    get('files').click();
    expect(inventory).toHaveBeenCalledOnce();
    type('Б');
    type('Бюд');
    type('Бюджет');
    vi.advanceTimersByTime(200);
    expect(get('file-results').children).toHaveLength(1);
    expect(get('file-option').dataset.queryFileOption).toBe(paths[1]);
    expect(plugin.getTasks).toHaveBeenCalledOnce();
    type('отчёт');
    modal.onClose();
    expect(vi.getTimerCount()).toBe(0);
});

it('selects by keyboard, announces the active folder and keeps the editor open on Escape', () => {
    const { get, search, type, key, chips, save } = open();
    get('files').click();
    expect(document.activeElement).toBe(search);
    type('отчет');
    key('ArrowDown');
    const active = document.getElementById(search.getAttribute('aria-activedescendant')!)!;
    expect(active.dataset.queryFileOption).toBe(paths[1]);
    expect(active.getAttribute('aria-selected')).toBe('true');
    key('Enter');
    expect(chips()).toEqual([paths[1]]);
    expect(search.value).toBe('отчет');
    expect([search.selectionStart, search.selectionEnd]).toEqual([0, search.value.length]);
    expect(document.activeElement).toBe(search);
    key('Escape');
    expect(get('files').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(get('files'));
    expect(save).not.toHaveBeenCalled();
});

it('supports disjoint paths and duplicate filenames, then removes only the chosen file', () => {
    const { get, type, key, chips, save } = open();
    get('files').click();
    type('отчёт');
    key('Enter');
    expect(get('file-results').children).toHaveLength(1);
    expect(get('file-option').dataset.queryFileOption).toBe(paths[1]);
    get('file-option').click();
    expect(chips()).toEqual(paths.slice(0, 2));
    vi.advanceTimersByTime(250);
    expect(get('count').textContent).toContain('2');
    get('file-remove').click();
    expect(chips()).toEqual([paths[1]]);
    expect(document.activeElement).toBe(get('file-remove'));
    get('files-done').click();
    get('apply').click();
    expect(readQuery(save.mock.calls[0][0]).values.filePaths).toEqual([paths[1]]);
});

it('handles the current note and reset without opening the vault inventory', () => {
    const { get, inventory, chips } = open();
    get('file-current').click();
    expect(chips()).toEqual([paths[2]]);
    expect(get('file-current').hidden).toBe(true);
    get('files-clear').click();
    expect(chips()).toEqual([]);
    get('file-current').click();
    get('reset').click();
    expect(chips()).toEqual([]);
    get('reset').click();
    expect(chips()).toEqual([paths[2]]);
    expect(inventory).not.toHaveBeenCalled();
});

it('restores saved file chips without listing files and allows notes without indexed tasks', () => {
    const m = readQuery('not done\nhide backlink');
    const initial = m.write({ ...m.values, filePaths: [paths[0], paths[2]] });
    const { get, chips, inventory, type, key, save } = open(initial);
    expect(chips()).toEqual([paths[0], paths[2]]);
    expect(inventory).not.toHaveBeenCalled();
    get('files').click();
    type('другое');
    key('Enter');
    get('apply').click();
    const query = save.mock.calls[0][0];
    expect(query).toContain('hide backlink');
    expect(readQuery(query).values.filePaths).toEqual([paths[0], paths[2], paths[3]]);
});

it('limits rendered options but still finds an exact name late in a broad result', () => {
    const files = [...Array.from({ length: 400 }, (_, i) => 'Отчёт ' + i + '.md'), ...paths];
    const { get, type } = open(undefined, files);
    get('files').click();
    expect(get('file-results').children).toHaveLength(30);
    type('отчёт');
    vi.advanceTimersByTime(125);
    expect(get('file-option').dataset.queryFileOption).toBe(paths[0]);
    expect(get('file-results').children).toHaveLength(30);
    type('ничего нет');
    vi.advanceTimersByTime(125);
    expect(get('file-results').children).toHaveLength(0);
});

it('does not propose the same note twice, and never uses an HTML path as markup', () => {
    const files = ['<b>Тест</b>.md', 'Draft.md'];
    const found = matchNotePaths(
        files.map((path) => ({ path })),
        new Set([files[1]]),
        '',
    );
    expect(found.paths).toEqual([files[0]]);
    const { get } = open(undefined, files);
    get('files').click();
    expect(get('file-option').querySelector('b')).toBeNull();
});

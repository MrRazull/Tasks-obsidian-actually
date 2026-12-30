import moment from 'moment';
import { type App, Scope, type TFile } from 'obsidian';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { i18n } from '../../src/i18n/i18n';
import * as fileAccess from '../../src/Obsidian/File';
import { applyTaskLineChanges } from '../../src/Obsidian/TaskLineChanges';
import { TaskModal } from '../../src/Obsidian/TaskModal';
import { Task } from '../../src/Task/Task';
import { TaskLineChangesPreviewModal } from '../../src/TaskTools/TaskLineChangesPreviewModal';
import { TaskUpdateModal } from '../../src/TaskTools/TaskUpdateModal';
import { Status } from '../../src/Statuses/Status';
import { QuickSearchTasksModal } from '../../src/ui/QuickSearchTasksModal';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;
const copies = (count: number) =>
    Array.from({ length: count }, (_, index) =>
        new TaskBuilder()
            .description('Review plan')
            .path(`Daily/${index}/List.md`)
            .lineNumber(index)
            .precedingHeader(`Meeting ${index}`)
            .build(),
    );

function fixture(tasks: Task[], cardNavigation?: object) {
    const notes = new Map(
        tasks.map((task) => [task.path, '\n'.repeat(task.lineNumber) + task.originalMarkdown + '\n']),
    );
    const process = vi.fn(async (file: TFile, change: (before: string) => string) => {
        const after = change(notes.get(file.path)!);
        notes.set(file.path, after);
        return after;
    });
    const openFile = vi.fn();
    const app = {
        vault: {
            getFileByPath: (path: string) => ({ path, extension: 'md' }),
            read: async (file: TFile) => notes.get(file.path),
            process,
        },
        metadataCache: { getFileCache: () => null },
        plugins: { plugins: { 'obsidian-kanban': { cardNavigation } } },
        workspace: { getLeaf: () => ({ openFile }) },
    } as unknown as App;
    const save = vi.fn();
    const modal = new QuickSearchTasksModal(app, () => tasks, save);
    const close = vi.spyOn(modal, 'close');
    const el = modal.modalEl;
    document.body.appendChild(el);
    const input = (modal.inputEl = el.createEl('input'));
    const results = el.createDiv();
    let rows: Task[] = [];
    input.addEventListener('input', () => {
        rows = modal.getSuggestions(input.value);
        results.replaceChildren();
        rows.forEach((task, index) => {
            const row = results.createDiv();
            row.classList.toggle('is-selected', index === 0);
            modal.renderSuggestion(task, row);
        });
    });
    const search = (value: string) => {
        input.value = value;
        input.dispatchEvent(new Event('input'));
    };
    modal.onOpen();
    input.focus();
    search('Review');
    const fold = el.querySelector<HTMLButtonElement>('.tasks-quick-search-fold')!;
    const header = () => el.querySelector<HTMLButtonElement>('.tasks-quick-search-group-toggle')!;
    const sources = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.tasks-quick-search-source-open'));
    const press = (key: string, shiftKey = false) =>
        document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
        );
    return {
        app,
        notes,
        process,
        openFile,
        modal,
        save,
        close,
        el,
        input,
        rows: () => rows,
        search,
        fold,
        header,
        sources,
        press,
    };
}

beforeEach(() => updateSettings({ quickSearch: { fuzzyMatching: false } }));
afterEach(async () => {
    vi.restoreAllMocks();
    GlobalQuery.getInstance().reset();
    resetSettings();
    document.body.replaceChildren();
    await i18n.changeLanguage('en');
});

describe('Opt-in quick search groups', () => {
    it('keeps 37 ordinary results by default, reveals every source and restores the list without saving or writing', async () => {
        await i18n.changeLanguage('ru');
        const data = copies(37);
        const f = fixture(data);
        const original = f.rows();
        expect(original).toHaveLength(37);
        expect(f.fold.getAttribute('aria-checked')).toBe('false');
        expect(f.fold.textContent).toBe('Свернуть повторы');
        f.press('Tab', true);
        expect(document.activeElement).toBe(f.fold);
        f.fold.click();
        expect(f.fold.getAttribute('aria-checked')).toBe('true');
        expect(f.rows()).toEqual([original[0]]);
        expect(f.el.querySelector('.tasks-quick-search-count')?.textContent).toBe(
            'Найдено · 37 · После сворачивания · 1',
        );
        expect(f.header().textContent).toContain('37 источников');
        expect(f.el.querySelector('.tasks-quick-search-result-actions')).toBeNull();
        expect(f.header().getAttribute('aria-expanded')).toBe('false');
        f.modal.selectSuggestion(f.rows()[0], new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(f.close).not.toHaveBeenCalled();
        expect(f.header().getAttribute('aria-expanded')).toBe('true');
        expect(f.el.querySelector('.tasks-quick-search-source-hint')?.textContent).toContain('«Изменить»');
        const sources = f.sources();
        expect(sources).toHaveLength(37);
        sources.forEach((button, index) => {
            expect(button.textContent).toContain(original[index].path);
            expect(button.textContent).toContain('Строка ' + (original[index].lineNumber + 1));
            expect(button.textContent).toContain(original[index].precedingHeader);
        });
        expect(document.activeElement).toBe(sources[0]);
        f.press('ArrowDown');
        expect(document.activeElement).toBe(sources[1]);
        f.press('End');
        expect(document.activeElement).toBe(sources[36]);
        f.press('ArrowUp');
        expect(document.activeElement).toBe(sources[35]);
        f.press('ArrowRight');
        expect(document.activeElement).toBe(
            sources[35].parentElement!.querySelector('.tasks-quick-search-result-edit'),
        );
        f.press('ArrowLeft');
        expect(document.activeElement).toBe(sources[35]);
        f.press('Home');
        expect(document.activeElement).toBe(sources[0]);
        f.press('Escape');
        expect(f.header().getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(f.input);
        f.fold.click();
        expect(f.rows()).toEqual(original);
        expect(f.save).not.toHaveBeenCalled();
        expect(f.process).not.toHaveBeenCalled();
        expect(f.openFile).not.toHaveBeenCalled();
    });

    it('edits, previews, applies and undoes only the selected source among 37 matching lines', async () => {
        const f = fixture(copies(37));
        const before = new Map(f.notes);
        const selected = f.rows()[19];
        const editors: TaskModal[] = [];
        const previews: TaskLineChangesPreviewModal[] = [];
        vi.spyOn(TaskModal.prototype, 'open').mockImplementation(function (this: TaskModal) {
            editors.push(this);
        });
        vi.spyOn(TaskLineChangesPreviewModal.prototype, 'open').mockImplementation(function (
            this: TaskLineChangesPreviewModal,
        ) {
            previews.push(this);
        });
        f.fold.click();
        f.header().click();
        f.sources()[19].parentElement!.querySelector<HTMLButtonElement>('.tasks-quick-search-result-edit')!.click();
        expect(editors).toHaveLength(1);
        expect(editors[0].task).toBe(selected);
        await editors[0].onSubmit([new Task({ ...selected, status: Status.DONE })]);
        expect(previews).toHaveLength(1);
        const changes = previews[0]['params'].changes;
        expect(changes).toHaveLength(1);
        expect(changes[0].task).toBe(selected);
        expect(f.process).not.toHaveBeenCalled();
        const undo = await applyTaskLineChanges(f.app, changes);
        expect(f.process).toHaveBeenCalledOnce();
        expect(f.notes.get(selected.path)).toContain('- [x] Review plan');
        for (const [path, text] of before) if (path !== selected.path) expect(f.notes.get(path)).toBe(text);
        await undo();
        expect(f.notes).toEqual(before);
    });

    it('uses the specific row for update, board and source navigation, including the first member', async () => {
        const api = { canOpen: () => true, openWithResult: vi.fn(async () => null) };
        const f = fixture(copies(4), api);
        const original = f.rows();
        const updates: Task[] = [];
        vi.spyOn(TaskUpdateModal.prototype, 'open').mockImplementation(function (this: TaskUpdateModal) {
            updates.push(this['params'].task);
        });
        const sourceFile = f.app.vault.getFileByPath(original[0].path)!;
        const locate = vi.spyOn(fileAccess, 'getTaskLineAndFile').mockResolvedValue([19, sourceFile]);
        f.fold.click();
        f.modal.onChooseSuggestion(f.rows()[0], new MouseEvent('click'));
        expect(locate).not.toHaveBeenCalled();
        f.header().click();
        const source = f.sources()[2].parentElement!;
        source.querySelector<HTMLButtonElement>('.tasks-quick-search-result-update')!.click();
        expect(updates[0]).toBe(original[2]);
        source.querySelector<HTMLButtonElement>('.tasks-quick-search-result-board')!.click();
        expect(api.openWithResult).toHaveBeenCalledExactlyOnceWith(original[2].path, original[2].originalMarkdown);
        expect(f.close).not.toHaveBeenCalled();
        f.sources()[0].click();
        expect(locate).toHaveBeenCalledExactlyOnceWith(original[0], f.app.vault);
        await vi.waitFor(() => expect(f.openFile).toHaveBeenCalledWith(sourceFile, { eState: { line: 19 } }));
        expect(f.close).toHaveBeenCalledOnce();
    });

    it('bounds large DOM groups, routes keymap navigation across pages and discards stale members on a new search', () => {
        const register = vi.spyOn(Scope.prototype, 'register');
        const f = fixture(copies(121));
        const original = f.rows();
        f.fold.click();
        f.press('Tab');
        expect(document.activeElement).toBe(f.header());
        const dispatch = (name: string) => {
            const handler = [...register.mock.calls].reverse().find((args) => args[1] === name)?.[2];
            return handler!(new KeyboardEvent('keydown', { key: name }), {} as never);
        };
        expect(dispatch('Enter')).toBe(false);
        expect(f.sources()).toHaveLength(50);
        expect(dispatch('End')).toBe(false);
        expect(f.sources()).toHaveLength(21);
        expect(document.activeElement?.textContent).toContain(original[120].path);
        expect(dispatch('Home')).toBe(false);
        expect(document.activeElement?.textContent).toContain(original[0].path);
        f.el.querySelector<HTMLButtonElement>('.tasks-quick-search-source-pages button:last-child')!.click();
        expect(document.activeElement?.textContent).toContain(original[50].path);
        expect(dispatch('ArrowUp')).toBe(false);
        expect(document.activeElement?.textContent).toContain(original[49].path);
        f.input.focus();
        f.search('missing');
        expect(f.sources()).toHaveLength(0);
        expect(f.header()).toBeNull();
        expect(f.rows()).toEqual([]);
        f.search('review');
        expect(f.header().getAttribute('aria-expanded')).toBe('false');
        f.modal.onClose();
        expect(f.el.querySelector('.tasks-quick-search-footer')).toBeNull();
    });
});

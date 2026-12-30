import type { TFile, Vault } from 'obsidian';

let nextId = 0;
const maxResults = 30;

function normalize(text: string) {
    return text.toLowerCase().replace(/ё/g, 'е').replace(/\\/g, '/');
}

function noteName(path: string) {
    return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
}

// Scan the in-memory file references only. Keep the candidate set and DOM bounded,
// even when a short search matches the entire vault.
export function matchNotePaths(files: readonly Pick<TFile, 'path'>[], selected: ReadonlySet<string>, query: string) {
    const needle = normalize(query.trim());
    const words = needle.split(/\s+/);
    const exact: string[] = [],
        prefix: string[] = [],
        matches: string[] = [];
    let total = 0;
    for (const { path } of files) {
        if (selected.has(path)) continue;
        if (!needle) {
            if (matches.length < maxResults) matches.push(path);
            if (++total > maxResults) break;
            continue;
        }
        const text = normalize(path);
        if (!words.every((word) => text.includes(word))) continue;
        const name = noteName(text);
        const bucket =
            name === needle || text === needle || text === needle + '.md'
                ? exact
                : name.startsWith(needle)
                  ? prefix
                  : matches;
        if (bucket.length < maxResults) bucket.push(path);
        total++;
    }
    return { paths: [...exact, ...prefix, ...matches].slice(0, maxResults), truncated: total > maxResults };
}

function button(parent: HTMLElement, label: string) {
    const el = parent.createEl('button');
    el.type = 'button';
    el.textContent = label;
    return el;
}

/** Inline multi-file selector. A file is added only by click or Enter, never on blur. */
export class TaskQueryBuilderFiles {
    readonly toggle: HTMLButtonElement;
    private readonly current: HTMLButtonElement;
    private readonly portable: HTMLButtonElement;
    private readonly clear: HTMLButtonElement;
    private readonly chips: HTMLElement;
    private readonly panel: HTMLElement;
    private readonly input: HTMLInputElement;
    private readonly results: HTMLElement;
    private readonly status: HTMLElement;
    private readonly hint: HTMLElement;
    private readonly selected: Set<string>;
    private files: TFile[] = [];
    private timer?: number;
    private index = -1;
    private readonly id = 'tqb-files-' + ++nextId;

    constructor(
        parent: HTMLElement,
        private readonly vault: Vault,
        private readonly currentPath: string,
        initial: string[],
        locked: boolean,
        private readonly onChange: (paths: string[], dynamic: boolean) => void,
        private dynamic = false,
    ) {
        this.selected = new Set(initial);
        const area = parent.createDiv({ cls: 'tqb-files' });
        const bar = area.createDiv({ cls: 'tqb-files-bar' });
        this.toggle = button(bar, 'Выбрать заметки');
        this.toggle.dataset.queryFiles = '';
        this.toggle.setAttribute('aria-controls', this.id);
        this.toggle.setAttribute('aria-expanded', 'false');
        this.toggle.addEventListener('click', () => (this.panel.hidden ? this.open() : this.collapse()));
        this.current = button(bar, 'Именно этот файл');
        this.current.dataset.queryFileCurrent = '';
        this.current.title = 'При копировании списка сохранится путь ' + currentPath;
        this.current.setAttribute('aria-label', 'Именно этот файл · ' + currentPath);
        this.current.addEventListener('click', () => this.add(currentPath));
        this.portable = button(bar, 'Из заметки со списком');
        this.portable.dataset.queryFileDynamic = '';
        this.portable.title = 'В каждой копии списка будут задачи той заметки, куда его вставили.';
        this.portable.addEventListener('click', () => {
            if (this.dynamic || this.portable.disabled) return;
            this.collapse();
            this.selected.clear();
            this.dynamic = true;
            this.changed();
            this.portable.focus();
        });
        this.clear = button(bar, 'Искать во всех');
        this.clear.dataset.queryFilesClear = '';
        this.clear.addEventListener('click', () => {
            this.selected.clear();
            this.dynamic = false;
            this.changed();
            (this.panel.hidden ? this.toggle : this.input).focus();
        });
        this.chips = area.createDiv({ cls: 'tqb-file-chips' });
        this.hint = area.createDiv({ cls: 'tqb-files-hint' });
        this.hint.id = this.id + '-hint';
        this.toggle.setAttribute('aria-describedby', this.hint.id);
        this.portable.setAttribute('aria-describedby', this.hint.id);
        this.current.setAttribute('aria-describedby', this.hint.id);
        this.panel = area.createDiv({ cls: 'tqb-file-picker' });
        this.panel.id = this.id;
        this.panel.hidden = true;
        const search = this.panel.createDiv({ cls: 'tqb-file-search' });
        this.input = search.createEl('input');
        this.input.type = 'text';
        this.input.placeholder = 'Название или папка заметки';
        this.input.dataset.queryFileSearch = '';
        this.input.autocomplete = 'off';
        this.input.spellcheck = false;
        this.input.setAttribute('role', 'combobox');
        this.input.setAttribute('aria-label', 'Поиск заметок по названию или пути');
        this.input.setAttribute('aria-autocomplete', 'list');
        this.input.setAttribute('aria-controls', this.id + '-results');
        this.input.setAttribute('aria-expanded', 'false');
        this.input.setAttribute('aria-describedby', this.id + '-status');
        this.input.addEventListener('keydown', (event) => this.keydown(event));
        this.input.addEventListener('input', () => {
            this.cancelSearch();
            this.results.empty();
            this.input.removeAttribute('aria-activedescendant');
            this.results.setAttribute('aria-busy', 'true');
            this.timer = window.setTimeout(() => this.search(), 120);
        });
        const done = button(search, 'Готово');
        done.dataset.queryFilesDone = '';
        done.addEventListener('click', () => this.collapse());
        this.results = this.panel.createDiv({ cls: 'tqb-file-results' });
        this.results.id = this.id + '-results';
        this.results.dataset.queryFileResults = '';
        this.results.setAttribute('role', 'listbox');
        this.results.setAttribute('aria-label', 'Заметки для поиска задач');
        this.status = this.panel.createDiv({ cls: 'tqb-files-hint' });
        this.status.id = this.id + '-status';
        this.status.setAttribute('role', 'status');
        this.toggle.disabled = locked;
        this.draw();
    }

    private open() {
        this.files = this.vault.getMarkdownFiles();
        this.panel.hidden = false;
        this.toggle.setAttribute('aria-expanded', 'true');
        this.input.setAttribute('aria-expanded', 'true');
        this.search();
        this.input.focus();
        this.input.scrollIntoView?.({ block: 'nearest' });
    }

    collapse() {
        if (this.panel.hidden) return false;
        this.dispose();
        this.panel.hidden = true;
        this.input.value = '';
        this.input.removeAttribute('aria-activedescendant');
        this.toggle.setAttribute('aria-expanded', 'false');
        this.input.setAttribute('aria-expanded', 'false');
        this.toggle.focus();
        return true;
    }

    reset(paths: readonly string[] = [], dynamic = false) {
        if (this.toggle.disabled) return;
        this.dynamic = dynamic;
        this.selected.clear();
        for (const path of paths) this.selected.add(path);
        this.collapse();
        this.draw();
    }

    private draw() {
        const count = this.selected.size;
        const onlyCurrent = count === 1 && this.selected.has(this.currentPath);
        this.toggle.textContent = this.toggle.disabled
            ? 'Заметки указаны в тексте списка'
            : this.dynamic
              ? 'Выбрать вместо неё'
              : count
                ? 'Добавить заметки'
                : 'Выбрать заметки';
        this.current.hidden = this.toggle.disabled || !this.currentPath || this.selected.has(this.currentPath);
        this.current.textContent = count ? 'Добавить открытую' : 'Именно этот файл';
        this.portable.hidden = this.toggle.disabled || !this.currentPath;
        this.portable.disabled = this.portable.hidden || (count > 0 && !onlyCurrent);
        this.portable.setAttribute('aria-pressed', String(this.dynamic));
        this.clear.hidden = this.toggle.disabled || (!count && !this.dynamic);
        this.chips.empty();
        this.hint.textContent = this.toggle.disabled
            ? 'Место поиска задано вручную.'
            : this.dynamic
              ? 'В каждой копии списка будут задачи из той заметки, куда его вставили.'
              : onlyCurrent
                ? 'При копировании списка сохранится выбранный путь.'
                : count
                  ? 'Ищу в выбранных файлах. Чтобы перейти к шаблону, сначала снимите выбор.'
                  : 'Ищу во всех заметках. Для шаблона выберите «Из заметки со списком».';
        if (this.dynamic && !this.toggle.disabled) {
            const chip = this.chips.createDiv({ cls: 'tqb-file-chip' });
            chip.dataset.queryFileDynamicChip = '';
            chip.createSpan().textContent = 'Из заметки со списком';
            const remove = button(chip, '×');
            remove.dataset.queryFileDynamicRemove = '';
            remove.setAttribute('aria-label', 'Убрать ограничение по заметке со списком');
            remove.title = 'Искать во всех заметках';
            remove.addEventListener('click', () => {
                this.dynamic = false;
                this.changed();
                this.portable.focus();
            });
        }
        for (const path of this.selected) {
            const chip = this.chips.createDiv({ cls: 'tqb-file-chip' });
            chip.dataset.queryFileChip = path;
            chip.createSpan().textContent = path.replace(/\.md$/i, '');
            if (this.toggle.disabled) continue;
            const remove = button(chip, '×');
            remove.dataset.queryFileRemove = path;
            remove.setAttribute('aria-label', 'Убрать заметку ' + path);
            remove.title = 'Убрать из выбора';
            remove.addEventListener('click', () => {
                const position = Array.from(this.selected).indexOf(path);
                this.selected.delete(path);
                this.changed();
                const buttons = this.chips.querySelectorAll('button');
                (buttons[Math.min(position, buttons.length - 1)] ?? this.toggle).focus();
            });
        }
    }

    private changed() {
        this.draw();
        if (!this.panel.hidden) this.search();
        this.onChange(Array.from(this.selected), this.dynamic);
    }

    private add(path: string) {
        if (this.toggle.disabled || this.selected.has(path)) return;
        this.dynamic = false;
        this.selected.add(path);
        this.changed();
        if (this.panel.hidden) {
            this.toggle.focus();
        } else {
            this.input.focus();
            this.input.select();
        }
    }

    private cancelSearch() {
        window.clearTimeout(this.timer);
        this.timer = undefined;
    }

    private search() {
        this.cancelSearch();
        const { paths, truncated } = matchNotePaths(this.files, this.selected, this.input.value);
        this.results.empty();
        this.results.removeAttribute('aria-busy');
        this.input.removeAttribute('aria-activedescendant');
        this.index = -1;
        for (const [index, path] of paths.entries()) {
            const item = this.results.createDiv({ cls: 'tqb-file-option' });
            item.id = this.id + '-item-' + index;
            item.dataset.queryFileOption = path;
            item.setAttribute('role', 'option');
            item.setAttribute('aria-selected', 'false');
            item.setAttribute('aria-label', path);
            item.createSpan().textContent = noteName(path);
            const slash = path.lastIndexOf('/');
            item.createEl('small').textContent = slash < 0 ? 'Корень хранилища' : path.slice(0, slash);
            item.addEventListener('mousedown', (event) => event.preventDefault());
            item.addEventListener('click', () => this.add(path));
        }
        this.results.scrollTop = 0;
        if (paths.length) this.activate(0);
        const info = !paths.length
            ? this.input.value.trim()
                ? 'Среди оставшихся заметок совпадений нет.'
                : 'Больше нет заметок для выбора.'
            : truncated
              ? 'Показаны первые ' + maxResults + '. Уточните название или папку.'
              : 'Можно добавить · ' + paths.length;
        this.status.textContent = (this.selected.size ? 'Выбрано · ' + this.selected.size + '. ' : '') + info;
    }

    private activate(index: number) {
        const items = this.results.children;
        if (!items.length) return;
        items[this.index]?.setAttribute('aria-selected', 'false');
        this.index = index;
        const item = items[index];
        item.setAttribute('aria-selected', 'true');
        this.input.setAttribute('aria-activedescendant', item.id);
    }

    private keydown(event: KeyboardEvent) {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.collapse();
            return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (this.timer !== undefined) this.search();
        const items = this.results.children;
        if (!items.length) return;
        if (event.key === 'Enter') {
            const path = (items[this.index] as HTMLElement)?.dataset.queryFileOption;
            if (path && !event.repeat) this.add(path);
            return;
        }
        this.activate((this.index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
        items[this.index].scrollIntoView?.({ block: 'nearest' });
    }

    dispose() {
        this.cancelSearch();
        this.files = [];
        this.results.empty();
    }
}

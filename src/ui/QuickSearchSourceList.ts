import { i18n } from '../i18n/i18n';
import type { Task } from '../Task/Task';

// Keep the cost of expanding a large template bounded, independently of SuggestModal's row limit.
const pageSize = 50;
export const sourceNavigationKeys = [
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Home',
    'End',
    'PageUp',
    'PageDown',
];

/** One expanded group. Only individual source rows have task actions. */
export class QuickSearchSourceList {
    private readonly panel: HTMLElement;
    private readonly buttons: HTMLButtonElement[] = [];
    private start = -1;

    constructor(
        public readonly toggle: HTMLButtonElement,
        private readonly sources: readonly Task[],
        private readonly open: (task: Task) => void,
        private readonly addActions: (task: Task, row: HTMLElement) => void,
    ) {
        this.panel = toggle.parentElement!.createDiv({ cls: 'tasks-quick-search-sources' });
        this.panel.id = toggle.id + '-sources';
        this.panel.setAttribute('role', 'group');
        this.panel.setAttribute('aria-labelledby', toggle.id);
        this.panel.addEventListener('click', (event) => event.stopPropagation());
        toggle.setAttribute('aria-controls', this.panel.id);
        toggle.setAttribute('aria-expanded', 'true');
    }

    public collapse() {
        this.toggle.setAttribute('aria-expanded', 'false');
        this.toggle.removeAttribute('aria-controls');
        this.panel.remove();
    }

    public focus(index: number) {
        const target = Math.min(this.sources.length - 1, Math.max(0, index));
        const start = target - (target % pageSize);
        if (this.start !== start) this.renderPage(start);
        const button = this.buttons[target - start];
        button.focus({ preventScroll: true });
        button.scrollIntoView?.({ block: 'nearest' });
    }

    public navigate(button: HTMLButtonElement, key: string): boolean {
        if (!this.panel.contains(button)) return false;
        const row = button.closest<HTMLElement>('.tasks-quick-search-source');
        const index = row ? Number(row.dataset.index) : this.start;
        switch (key) {
            case 'ArrowDown':
            case 'ArrowUp':
                this.focus(index + (key === 'ArrowDown' ? 1 : -1));
                return true;
            case 'Home':
            case 'End':
                this.focus(key === 'Home' ? 0 : this.sources.length - 1);
                return true;
            case 'PageDown':
            case 'PageUp':
                this.focus(index + (key === 'PageDown' ? pageSize : -pageSize));
                return true;
            case 'ArrowLeft':
            case 'ArrowRight': {
                if (!row) return false;
                const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>('button:enabled'));
                const offset = key === 'ArrowRight' ? 1 : -1;
                buttons[(buttons.indexOf(button) + offset + buttons.length) % buttons.length].focus();
                return true;
            }
            default:
                return false;
        }
    }

    private renderPage(start: number) {
        this.start = start;
        this.buttons.length = 0;
        this.panel.replaceChildren();
        this.panel.createDiv({ cls: 'tasks-quick-search-source-hint', text: i18n.t('quickSearch.sourceHint') });
        const end = Math.min(start + pageSize, this.sources.length);
        if (this.sources.length > pageSize) {
            const pager = this.panel.createDiv({ cls: 'tasks-quick-search-source-pages' });
            const previous = pager.createEl('button');
            previous.type = 'button';
            previous.textContent = i18n.t('quickSearch.previousSources');
            previous.disabled = start === 0;
            previous.addEventListener('click', () => this.focus(start - pageSize));
            pager.createSpan({ text: `${start + 1}–${end} / ${this.sources.length}` });
            const next = pager.createEl('button');
            next.type = 'button';
            next.textContent = i18n.t('quickSearch.nextSources');
            next.disabled = end === this.sources.length;
            next.addEventListener('click', () => this.focus(end));
        }
        for (let index = start; index < end; index++) {
            const task = this.sources[index];
            const line = i18n.t('quickSearch.sourceLine', { line: task.taskLocation.sourceLineNumber + 1 });
            const context = [line, task.precedingHeader].filter(Boolean).join(' · ');
            const row = this.panel.createDiv({ cls: 'tasks-quick-search-source' });
            row.setAttribute('role', 'group');
            row.dataset.index = String(index);
            const button = row.createEl('button', { cls: 'tasks-quick-search-source-open' });
            button.type = 'button';
            button.id = this.panel.id + '-' + index;
            button.createSpan({ text: task.path });
            button.createEl('small').textContent = context;
            button.addEventListener('click', () => this.open(task));
            row.setAttribute('aria-labelledby', button.id);
            this.buttons.push(button);
            this.addActions(task, row);
        }
    }
}

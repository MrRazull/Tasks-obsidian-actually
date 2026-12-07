import { type App, Modal, Notice } from 'obsidian';
import type { TaskLineChange } from '../Obsidian/TaskLineChanges';
import { applyTaskLineChanges } from '../Obsidian/TaskLineChanges';
import { i18n } from '../i18n/i18n';

export interface TaskLineChangesPreviewModalParams {
    app: App;
    changes: TaskLineChange[];
    title?: string;
}

/** Shows a line-by-line preview, applies it atomically, and keeps an explicit undo action available. */
export class TaskLineChangesPreviewModal extends Modal {
    private undoChange: (() => Promise<void>) | undefined;
    private applying = false;
    private undoing = false;
    private applyButton: HTMLButtonElement | undefined;
    private cancelButton: HTMLButtonElement | undefined;
    private undoButton: HTMLButtonElement | undefined;
    private doneButton: HTMLButtonElement | undefined;

    constructor(private readonly params: TaskLineChangesPreviewModalParams) {
        super(params.app);
    }

    public onOpen(): void {
        this.setTitle(this.params.title ?? i18n.t('taskTools.previewChanges'));
        const { contentEl } = this;
        const changes = this.params.changes.filter(
            (change) => change.task.originalMarkdown !== change.line || (change.followingLines?.length ?? 0) > 0,
        );
        if (changes.length === 0) {
            contentEl.createDiv({ attr: { role: 'status' }, text: i18n.t('taskTools.noChanges') });
            this.addDoneButton(contentEl);
            return;
        }

        contentEl.createDiv({
            cls: 'tasks-line-change-preview-count',
            text: i18n.t('taskTools.sourceTasksWillChange', { count: changes.length }),
        });

        for (const change of changes) {
            const row = contentEl.createDiv({ cls: 'tasks-line-change-preview-row' });
            row.createDiv({ cls: 'tasks-line-change-preview-location', text: change.task.path });
            row.createDiv({ cls: 'tasks-line-change-preview-label', text: i18n.t('taskTools.before') });
            const before = row.createEl('pre', { cls: 'tasks-line-change-preview-before' });
            before.textContent = change.task.originalMarkdown;
            row.createDiv({ cls: 'tasks-line-change-preview-label', text: i18n.t('taskTools.after') });
            const after = row.createEl('pre', { cls: 'tasks-line-change-preview-after' });
            after.textContent = [change.line, ...(change.followingLines ?? [])].join('\n');
        }

        const buttons = contentEl.createDiv({ cls: ['tasks-line-change-preview-buttons', 'modal-button-container'] });
        const cancel = buttons.createEl('button', { text: i18n.t('taskEditor.cancel') });
        cancel.addEventListener('click', () => this.close());
        const apply = buttons.createEl('button', { cls: 'mod-cta', text: i18n.t('taskTools.applyChanges') });
        this.cancelButton = cancel;
        this.applyButton = apply;
        apply.addEventListener('click', () => void this.apply(changes));
    }

    public onClose(): void {
        this.contentEl.empty();
    }

    private async apply(changes: TaskLineChange[]): Promise<void> {
        if (this.applying) {
            return;
        }
        this.applying = true;
        if (this.applyButton) {
            this.applyButton.disabled = true;
        }
        if (this.cancelButton) {
            this.cancelButton.disabled = true;
        }
        try {
            this.undoChange = await applyTaskLineChanges(this.app, changes);
            this.contentEl.empty();
            this.setStatusTitle('taskTools.changesSaved');
            const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
            const undo = actions.createEl('button', { text: i18n.t('taskTools.undoChanges') });
            undo.addEventListener('click', () => void this.undo());
            const done = actions.createEl('button', { cls: 'mod-cta', text: i18n.t('taskTools.done') });
            done.addEventListener('click', () => this.close());
            this.undoButton = undo;
            this.doneButton = done;
            done.focus();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error('Tasks: Could not apply the previewed task changes.', error);
            this.showError(message);
            new Notice(message);
        } finally {
            this.applying = false;
            if (this.applyButton) {
                this.applyButton.disabled = false;
            }
            if (this.cancelButton) {
                this.cancelButton.disabled = false;
            }
        }
    }

    private async undo(): Promise<void> {
        if (!this.undoChange || this.undoing) {
            return;
        }
        this.undoing = true;
        if (this.undoButton) {
            this.undoButton.disabled = true;
        }
        if (this.doneButton) {
            this.doneButton.disabled = true;
        }
        try {
            await this.undoChange();
            this.undoChange = undefined;
            this.contentEl.empty();
            this.setStatusTitle('taskTools.changesUndone');
            this.addDoneButton(this.contentEl);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error('Tasks: Could not undo the task changes.', error);
            this.showError(message);
            new Notice(message);
        } finally {
            this.undoing = false;
            if (this.undoButton) {
                this.undoButton.disabled = false;
            }
            if (this.doneButton) {
                this.doneButton.disabled = false;
            }
        }
    }

    private addDoneButton(container: HTMLElement): void {
        const actions = container.createDiv({ cls: 'modal-button-container' });
        const close = actions.createEl('button', { cls: 'mod-cta', text: i18n.t('taskTools.done') });
        close.addEventListener('click', () => this.close());
        close.focus();
    }

    private setStatusTitle(key: 'taskTools.changesSaved' | 'taskTools.changesUndone'): void {
        this.setTitle(i18n.t(key));
        this.titleEl.setAttribute('role', 'status');
    }

    private showError(message: string): void {
        const existing = this.contentEl.querySelector<HTMLDivElement>('.tasks-line-change-preview-error');
        if (existing) {
            existing.setText(message);
            return;
        }
        this.contentEl.createDiv({
            cls: 'tasks-line-change-preview-error',
            attr: { role: 'alert' },
            text: message,
        });
    }
}

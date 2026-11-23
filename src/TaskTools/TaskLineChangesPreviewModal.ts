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
            contentEl.createDiv({ text: i18n.t('taskTools.noChanges') });
            this.addCloseButton(contentEl);
            return;
        }

        contentEl.createDiv({
            cls: 'tasks-line-change-preview-count',
            text: `${changes.length} source task${changes.length === 1 ? '' : 's'} will change.`,
        });

        for (const change of changes) {
            const row = contentEl.createDiv({ cls: 'tasks-line-change-preview-row' });
            row.createDiv({ cls: 'tasks-line-change-preview-location', text: change.task.path });
            const before = row.createEl('pre', { cls: 'tasks-line-change-preview-before' });
            before.textContent = change.task.originalMarkdown;
            const after = row.createEl('pre', { cls: 'tasks-line-change-preview-after' });
            after.textContent = [change.line, ...(change.followingLines ?? [])].join('\n');
        }

        const buttons = contentEl.createDiv({ cls: 'tasks-line-change-preview-buttons' });
        const cancel = buttons.createEl('button', { text: i18n.t('taskEditor.cancel') });
        cancel.addEventListener('click', () => this.close());
        const apply = buttons.createEl('button', { cls: 'mod-cta', text: i18n.t('taskEditor.save') });
        apply.addEventListener('click', () => void this.apply(changes));
    }

    public onClose(): void {
        this.contentEl.empty();
    }

    private async apply(changes: TaskLineChange[]): Promise<void> {
        try {
            this.undoChange = await applyTaskLineChanges(this.app, changes);
            this.contentEl.empty();
            this.contentEl.createDiv({ text: i18n.t('taskTools.applyChanges') });
            const undo = this.contentEl.createEl('button', { text: i18n.t('taskTools.undoChanges') });
            undo.addEventListener('click', () => void this.undo());
            this.addCloseButton(this.contentEl);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error('Tasks: Could not apply the previewed task changes.', error);
            new Notice(message);
        }
    }

    private async undo(): Promise<void> {
        if (!this.undoChange) {
            return;
        }
        try {
            await this.undoChange();
            this.undoChange = undefined;
            this.contentEl.empty();
            this.contentEl.createDiv({ text: i18n.t('taskTools.undoChanges') });
            this.addCloseButton(this.contentEl);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error('Tasks: Could not undo the task changes.', error);
            new Notice(message);
        }
    }

    private addCloseButton(container: HTMLElement): void {
        const close = container.createEl('button', { text: i18n.t('taskEditor.cancel') });
        close.addEventListener('click', () => this.close());
    }
}

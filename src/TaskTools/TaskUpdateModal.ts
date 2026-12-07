import { type App, Modal, Notice } from 'obsidian';
import type { Task } from '../Task/Task';
import { i18n } from '../i18n/i18n';
import { TaskLineChangesPreviewModal } from './TaskLineChangesPreviewModal';
import { taskWithAppendedUpdate } from './TaskUpdate';

export interface TaskUpdateModalParams {
    app: App;
    task: Task;
}

/** Collects an update and passes the resulting same-line replacement to the preview/undo flow. */
export class TaskUpdateModal extends Modal {
    constructor(private readonly params: TaskUpdateModalParams) {
        super(params.app);
    }

    public onOpen(): void {
        const { app, task } = this.params;
        this.setTitle(i18n.t('quickSearch.appendUpdate'));

        const label = this.contentEl.createEl('label', {
            text: i18n.t('quickSearch.updatePrompt'),
            cls: 'tasks-quick-search-update-label',
        });
        const textarea = label.createEl('textarea', {
            attr: { 'aria-label': i18n.t('quickSearch.updatePrompt'), rows: '4' },
            cls: 'tasks-quick-search-update-input',
        });
        textarea.placeholder = i18n.t('quickSearch.updatePrompt');
        this.contentEl.createDiv({
            cls: 'tasks-quick-search-update-description',
            text: i18n.t('quickSearch.updateDescription'),
        });

        const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
        const cancel = actions.createEl('button', { text: i18n.t('taskEditor.cancel') });
        cancel.addEventListener('click', () => this.close());
        const save = actions.createEl('button', { cls: 'mod-cta', text: i18n.t('quickSearch.reviewUpdate') });
        save.addEventListener('click', () => {
            try {
                const updatedTask = taskWithAppendedUpdate(task, textarea.value);
                this.close();
                new TaskLineChangesPreviewModal({
                    app,
                    title: i18n.t('taskTools.previewChanges'),
                    changes: [{ task, line: updatedTask.toFileLineString() }],
                }).open();
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                new Notice(message);
            }
        });
    }

    public onClose(): void {
        this.contentEl.empty();
    }
}

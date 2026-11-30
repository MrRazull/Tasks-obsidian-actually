import { type App, setIcon } from 'obsidian';
import { Modal } from 'obsidian';
import { mount, unmount } from 'svelte';

import EditTask from '../ui/EditTask.svelte';
import type { Task } from '../Task/Task';
import { StatusRegistry } from '../Statuses/StatusRegistry';
import { Status } from '../Statuses/Status';
import { i18n } from '../i18n/i18n';
import { OptionsModal } from './OptionsModal';

export interface TaskModalParams {
    app: App;
    task: Task;
    onSaveSettings: () => Promise<void>;
    onSubmit: (updatedTasks: Task[]) => void;
    onCancel?: () => void;
    allTasks: Task[];
    allowDependencyEdits?: boolean;
}

export class TaskModal extends Modal {
    public readonly task: Task;
    public readonly onSaveSettings: () => Promise<void>;
    public readonly onSubmit: (updatedTasks: Task[]) => void;
    public readonly allTasks: Task[];
    public readonly allowDependencyEdits: boolean;
    private readonly onCancel?: () => void;
    private completed = false;
    private submitting = false;
    private _editTaskComponent: ReturnType<typeof mount> | undefined;

    constructor({ app, task, onSaveSettings, onSubmit, onCancel, allTasks, allowDependencyEdits }: TaskModalParams) {
        super(app);

        this.task = task;
        this.allTasks = allTasks;
        this.onSaveSettings = onSaveSettings;
        this.onCancel = onCancel;
        this.allowDependencyEdits = allowDependencyEdits ?? true;
        this.onSubmit = (updatedTasks: Task[]) => {
            if (this.completed) {
                return;
            }
            if (updatedTasks.length > 0) {
                onSubmit(updatedTasks);
                this.completed = true;
            }
            this.close();
        };
    }

    public onOpen(): void {
        const isEdit = this.task.originalMarkdown.trim() !== '' && this.task.description.trim() !== '';
        this.setTitle(isEdit ? i18n.t('taskEditor.edit') : i18n.t('taskEditor.create'));
        this.modalEl.classList.add('tasks-edit-modal-container');

        const optionsButton = this.modalEl.createEl('button', {
            attr: { type: 'button', 'aria-label': i18n.t('taskEditor.configureFields') },
            cls: [
                // Add same classes as the default Obsidian modal close button:
                'modal-close-button',
                'mod-raised',
                'clickable-icon',
                // But overload the 'inset-inline-end' property for a correct position:
                'modal-option-button',
            ],
        });
        setIcon(optionsButton, 'settings');
        optionsButton.onclick = () => {
            const optionsModal = new OptionsModal({
                app: this.app,
                onSave: () => this.onSaveSettings(),
            });
            optionsModal.open();
        };

        const { contentEl } = this;

        const statusOptions = this.getKnownStatusesAndCurrentTaskStatusIfNotKnown();

        this._editTaskComponent = mount(EditTask, {
            target: contentEl,
            props: {
                task: this.task,
                statusOptions: statusOptions,
                onSubmit: this.onSubmit,
                allTasks: this.allTasks,
                allowDependencyEdits: this.allowDependencyEdits,
                submitLabel: isEdit ? i18n.t('taskEditor.save') : i18n.t('taskEditor.create'),
                onSubmittingChange: (submitting: boolean) => {
                    this.submitting = submitting;
                },
            },
        });
    }

    /**
     * If the task being edited has an unknown status, make sure it is added
     * to the dropdown list.
     * This allows the user to switch to a different status and then change their
     * mind and return to the initial status.
     */
    private getKnownStatusesAndCurrentTaskStatusIfNotKnown() {
        const statusOptions: Status[] = StatusRegistry.getInstance().registeredStatuses;
        if (StatusRegistry.getInstance().bySymbol(this.task.status.symbol) === Status.EMPTY) {
            statusOptions.push(this.task.status);
        }
        return statusOptions;
    }

    public close(): void {
        // Saving can write linked tasks before the edited line is delivered.
        if (!this.submitting || this.completed) {
            super.close();
        }
    }

    public onClose(): void {
        if (this._editTaskComponent) {
            void unmount(this._editTaskComponent);
            this._editTaskComponent = undefined;
        }
        const { contentEl } = this;
        contentEl.empty();
        if (!this.completed) {
            this.completed = true;
            this.onCancel?.();
        }
    }
}

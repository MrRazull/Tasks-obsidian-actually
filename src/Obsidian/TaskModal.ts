import { type App, Modal, Scope } from 'obsidian';
import { mount, unmount } from 'svelte';

import EditTask from '../ui/EditTask.svelte';
import type { Task } from '../Task/Task';
import { StatusRegistry } from '../Statuses/StatusRegistry';
import { Status } from '../Statuses/Status';
import { i18n } from '../i18n/i18n';
import { DISMISS_DEPENDENCY_SEARCH_EVENT } from '../ui/DependencyHelpers';
import { type TaskLineChange, applyTaskLineChanges } from './TaskLineChanges';
import { OptionsModal } from './OptionsModal';

export interface TaskModalParams {
    app: App;
    task: Task;
    onSaveSettings: () => Promise<void>;
    onSubmit: (updatedTasks: Task[], links?: TaskLineChange[]) => void | Promise<void>;
    /** A preview owns the entire batch, including any linked tasks. */
    previewDependencies?: boolean;
    compareSource?: () => { original: string; current: string | undefined };
    canSubmit?: () => boolean;
    openConflictSource?: () => Promise<void>;
    onCancel?: () => void;
    allTasks: Task[];
    allowDependencyEdits?: boolean;
}

export class TaskModal extends Modal {
    public readonly task: Task;
    public readonly onSaveSettings: () => Promise<void>;
    public readonly onSubmit: (updatedTasks: Task[], links?: TaskLineChange[]) => void | false | Promise<void | false>;
    private readonly previewDependencies: boolean;
    private readonly compareSource?: TaskModalParams['compareSource'];
    public readonly allTasks: Task[];
    public readonly allowDependencyEdits: boolean;
    private readonly onCancel?: () => void;
    private readonly canSubmit?: () => boolean;
    private readonly openConflictSource?: () => Promise<void>;
    private completed = false;
    private submitting = false;
    private _editTaskComponent: ReturnType<typeof mount> | undefined;

    constructor({
        app,
        task,
        onSaveSettings,
        onSubmit,
        canSubmit,
        compareSource,
        previewDependencies,
        openConflictSource,
        onCancel,
        allTasks,
        allowDependencyEdits,
    }: TaskModalParams) {
        super(app);

        // Obsidian handles Escape in the modal keymap before the dependency input sees it.
        this.scope = new Scope(this.scope);
        this.scope.register([], 'Escape', (event) => {
            if (event.isComposing) return;

            const active = this.contentEl.ownerDocument.activeElement;
            if (
                active?.matches('input.tasks-modal-dependency-input[aria-expanded="true"]') &&
                this.contentEl.contains(active) &&
                !active.dispatchEvent(new Event(DISMISS_DEPENDENCY_SEARCH_EVENT, { cancelable: true }))
            ) {
                return false;
            }

            this.close();
            return false;
        });

        this.task = task;
        this.allTasks = allTasks;
        this.onSaveSettings = onSaveSettings;
        this.onCancel = onCancel;
        this.canSubmit = canSubmit;
        this.compareSource = compareSource;
        this.previewDependencies = previewDependencies ?? false;
        this.openConflictSource = openConflictSource;
        this.allowDependencyEdits = allowDependencyEdits ?? true;
        this.onSubmit = (updatedTasks, links) => {
            if (this.completed) {
                return;
            }
            if (updatedTasks.length > 0) {
                if (this.canSubmit && !this.canSubmit()) return false;
                const result = this.previewDependencies ? onSubmit(updatedTasks, links) : onSubmit(updatedTasks);
                if (result) {
                    return result.then(() => {
                        this.completed = true;
                        this.close();
                    });
                }
                this.completed = true;
            }
            this.close();
        };
    }

    public onOpen(): void {
        const isEdit = this.task.originalMarkdown.trim() !== '' && this.task.description.trim() !== '';
        this.setTitle(isEdit ? i18n.t('taskEditor.edit') : i18n.t('taskEditor.create'));
        this.modalEl.classList.add('tasks-edit-modal-container');

        const configureFields = () => {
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
                canSubmit: this.canSubmit,
                compareSource: this.compareSource,
                previewDependencies: this.previewDependencies,
                saveLinks: (changes: TaskLineChange[]) => applyTaskLineChanges(this.app, changes),
                openConflictSource: this.openConflictSource,
                allTasks: this.allTasks,
                allowDependencyEdits: this.allowDependencyEdits,
                configureFields,
                submitLabel: this.previewDependencies
                    ? i18n.t('taskEditor.previewChanges')
                    : isEdit
                      ? i18n.t('taskEditor.save')
                      : i18n.t('taskEditor.create'),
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

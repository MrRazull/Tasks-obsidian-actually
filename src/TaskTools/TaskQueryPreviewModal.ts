import { type App, Modal } from 'obsidian';
import type { OptionalTasksFile } from '../Scripting/TasksFile';
import type { Task } from '../Task/Task';
import { i18n } from '../i18n/i18n';
import {
    type QueryPreviewReason,
    type TaskQueryPreview,
    previewTaskMembership,
    previewTaskQueryChanges,
} from './TaskQueryPreview';

const MAX_ROWS_PER_SECTION = 100;
const MAX_CONTROL_TASK_CANDIDATES = 25;

export interface TaskQueryPreviewModalParams {
    app: App;
    tasks: Task[];
    currentSource: string;
    proposedSource?: string;
    tasksFile?: OptionalTasksFile;
}

/** Compare two query sources, explain changed membership, and let users pin control tasks. */
export class TaskQueryPreviewModal extends Modal {
    private readonly pinnedTasks = new Set<Task>();
    private preview: TaskQueryPreview | undefined;
    private currentQueryInput!: HTMLTextAreaElement;
    private proposedQueryInput!: HTMLTextAreaElement;
    private pinSearchInput!: HTMLInputElement;
    private previewEl!: HTMLDivElement;
    private controlCandidatesEl!: HTMLDivElement;
    private pinnedEl!: HTMLDivElement;

    constructor(private readonly params: TaskQueryPreviewModalParams) {
        super(params.app);
    }

    public onOpen(): void {
        this.setTitle(i18n.t('taskTools.queryPreview'));
        const { contentEl } = this;

        contentEl.createEl('label', { text: i18n.t('taskTools.currentQuery') });
        this.currentQueryInput = contentEl.createEl('textarea', {
            cls: 'tasks-query-preview-current-query',
            attr: { rows: '5', 'aria-label': i18n.t('taskTools.currentQuery') },
        });
        this.currentQueryInput.value = this.params.currentSource;

        contentEl.createEl('label', { text: i18n.t('taskTools.proposedQuery') });
        this.proposedQueryInput = contentEl.createEl('textarea', {
            cls: 'tasks-query-preview-proposed-query',
            attr: { rows: '5', 'aria-label': i18n.t('taskTools.proposedQuery') },
        });
        this.proposedQueryInput.value = this.params.proposedSource ?? this.params.currentSource;
        this.proposedQueryInput.addEventListener('input', () => this.updatePreview());
        this.currentQueryInput.addEventListener('input', () => this.updatePreview());

        contentEl.createEl('label', { text: i18n.t('taskTools.pinSearch') });
        this.pinSearchInput = contentEl.createEl('input', {
            cls: 'tasks-query-preview-control-search',
            attr: { type: 'search', 'aria-label': i18n.t('taskTools.pinSearch') },
        });
        this.pinSearchInput.addEventListener('input', () => this.updateControlCandidates());
        this.controlCandidatesEl = contentEl.createDiv({ cls: 'tasks-query-preview-control-candidates' });

        this.previewEl = contentEl.createDiv({ cls: 'tasks-query-preview-results' });
        this.pinnedEl = contentEl.createDiv({ cls: 'tasks-query-preview-pinned' });
        this.updatePreview();
    }

    public onClose(): void {
        this.contentEl.empty();
    }

    private updatePreview(): void {
        this.preview = previewTaskQueryChanges(
            this.params.tasks,
            this.currentQueryInput.value,
            this.proposedQueryInput.value,
            this.params.tasksFile,
        );
        this.previewEl.empty();
        this.pinnedEl.empty();
        if (this.preview.error) {
            this.previewEl.createDiv({ text: `${i18n.t('taskTools.invalidQuery')}: ${this.preview.error}` });
            this.renderPinnedControls();
            return;
        }

        const { added, excluded, currentTasks, proposedTasks } = this.preview;
        this.previewEl.createDiv({
            cls: 'tasks-query-preview-counts',
            text:
                `${i18n.t('taskTools.addedTasks')}: ${added.length}; ${i18n.t('taskTools.excludedTasks')}: ${excluded.length}` +
                ` (${currentTasks.length} → ${proposedTasks.length})`,
        });
        if (added.length === 0 && excluded.length === 0) {
            this.previewEl.createDiv({ text: i18n.t('taskTools.noChanges') });
        }
        this.renderChanges(i18n.t('taskTools.addedTasks'), added);
        this.renderChanges(i18n.t('taskTools.excludedTasks'), excluded);
        this.renderPinnedControls();
    }

    private renderChanges(label: string, changes: TaskQueryPreview['added']): void {
        if (changes.length === 0) {
            return;
        }
        const section = this.previewEl.createEl('details', { attr: { open: '' } });
        section.createEl('summary', { text: `${label} (${changes.length})` });
        for (const change of changes.slice(0, MAX_ROWS_PER_SECTION)) {
            const row = section.createDiv({ cls: 'tasks-query-preview-change' });
            row.createDiv({ text: `${change.task.descriptionWithoutTags} · ${change.task.path}` });
            row.createDiv({ cls: 'tasks-query-preview-reason', text: this.reasonText(change.reason) });
        }
        if (changes.length > MAX_ROWS_PER_SECTION) {
            section.createDiv({ text: `${changes.length - MAX_ROWS_PER_SECTION} more tasks are not shown.` });
        }
    }

    private renderPinnedControls(): void {
        this.controlCandidatesEl.empty();
        this.pinnedEl.empty();
        const search = this.pinSearchInput.value.trim().toLowerCase();
        if (search) {
            const matches = this.params.tasks
                .filter((task) => `${task.descriptionWithoutTags} ${task.path}`.toLowerCase().includes(search))
                .slice(0, MAX_CONTROL_TASK_CANDIDATES);
            for (const task of matches) {
                const row = this.controlCandidatesEl.createDiv({ cls: 'tasks-query-preview-control-candidate' });
                row.createSpan({ text: `${task.descriptionWithoutTags} · ${task.path}` });
                const isPinned = this.pinnedTasks.has(task);
                const button = row.createEl('button', {
                    text: i18n.t(isPinned ? 'taskTools.unpinControlTask' : 'taskTools.pinControlTask'),
                });
                button.addEventListener('click', () => {
                    if (isPinned) {
                        this.pinnedTasks.delete(task);
                    } else {
                        this.pinnedTasks.add(task);
                    }
                    this.renderPinnedControls();
                });
            }
        }

        if (!this.preview || this.pinnedTasks.size === 0) {
            return;
        }
        this.pinnedEl.createEl('h3', { text: i18n.t('taskTools.pinnedControlTasks') });
        for (const task of this.pinnedTasks) {
            const membership = previewTaskMembership(this.preview, task, this.params.tasks);
            const row = this.pinnedEl.createDiv({ cls: 'tasks-query-preview-pinned-task' });
            row.createDiv({ text: `${task.descriptionWithoutTags} · ${task.path}` });
            row.createDiv({
                text: `${i18n.t('taskTools.currentQuery')}: ${membership.inCurrent ? i18n.t('taskTools.inResults') : this.reasonText(membership.currentReason)}`,
            });
            row.createDiv({
                text: `${i18n.t('taskTools.proposedQuery')}: ${membership.inProposed ? i18n.t('taskTools.inResults') : this.reasonText(membership.proposedReason)}`,
            });
        }
    }

    private updateControlCandidates(): void {
        this.renderPinnedControls();
    }

    private reasonText(reason: QueryPreviewReason | undefined): string {
        if (!reason) {
            return '';
        }
        switch (reason.type) {
            case 'filter':
                return `${i18n.t('taskTools.queryFilterReason')}: ${reason.instruction}`;
            case 'limit':
                return i18n.t('taskTools.resultLimitReason');
            case 'error':
                return `${i18n.t('taskTools.invalidQuery')}: ${reason.message}`;
        }
    }
}

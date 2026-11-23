import { type App, Modal } from 'obsidian';
import { DateFallback } from '../DateTime/DateFallback';
import type { Task } from '../Task/Task';
import { Task as TaskClass } from '../Task/Task';
import { i18n } from '../i18n/i18n';
import { TaskLineChangesPreviewModal } from './TaskLineChangesPreviewModal';
import {
    type TaskIntegrityIssue,
    type TaskIntegrityIssueType,
    inspectTaskIntegrity,
    taskWithSuggestedFix,
} from './TaskIntegrityInspector';

export interface TaskIntegrityInspectorModalParams {
    app: App;
    tasks: Task[];
}

/** Inspect indexed task data and stage one or many line-safe fixes for preview and undo. */
export class TaskIntegrityInspectorModal extends Modal {
    private readonly issues: TaskIntegrityIssue[];
    private readonly manualLineChanges = new Map<Task, string>();
    private readonly selectedIssueIds = new Set<string>();
    private statusEl!: HTMLDivElement;

    constructor(private readonly params: TaskIntegrityInspectorModalParams) {
        super(params.app);
        this.issues = inspectTaskIntegrity(params.tasks);
    }

    public onOpen(): void {
        this.setTitle(i18n.t('taskTools.integrityInspector'));
        this.contentEl.createDiv({
            cls: 'tasks-integrity-count',
            text: `${this.issues.length} issue${this.issues.length === 1 ? '' : 's'} found in indexed tasks.`,
        });
        this.statusEl = this.contentEl.createDiv({ cls: 'tasks-integrity-status' });
        if (this.issues.length === 0) {
            this.contentEl.createDiv({ text: i18n.t('taskTools.noChanges') });
        }

        const list = this.contentEl.createDiv({ cls: 'tasks-integrity-issues' });
        for (const issue of this.issues) {
            this.renderIssue(list, issue);
        }

        const preview = this.contentEl.createEl('button', {
            cls: 'mod-cta',
            text: i18n.t('taskTools.previewChanges'),
        });
        preview.addEventListener('click', () => this.previewChanges());
    }

    public onClose(): void {
        this.contentEl.empty();
    }

    private renderIssue(container: HTMLElement, issue: TaskIntegrityIssue): void {
        const row = container.createDiv({ cls: 'tasks-integrity-issue' });
        const label = i18n.t(issueLabelKey(issue.type));
        const hasSuggestion = issue.type === 'duplicate-id' || issue.type === 'missing-dependency';
        const selection = row.createEl('input', {
            type: 'checkbox',
            cls: 'tasks-integrity-issue-select',
            attr: { 'aria-label': `${i18n.t('taskTools.previewChanges')}: ${label}` },
        });
        selection.disabled = !hasSuggestion;
        selection.addEventListener('change', () => {
            if (selection.checked) {
                this.selectedIssueIds.add(issue.id);
            } else {
                this.selectedIssueIds.delete(issue.id);
            }
        });

        const description = row.createDiv({ cls: 'tasks-integrity-issue-description' });
        description.createDiv({ text: `${label}: ${issue.details}` });
        description.createDiv({ text: `${issue.task.descriptionWithoutTags} · ${issue.task.path}` });
        if (issue.relatedTasks.length > 0) {
            description.createDiv({
                text: `${i18n.t('taskTools.relatedTasks')}: ${issue.relatedTasks
                    .map((task) => `${task.descriptionWithoutTags} (${task.path})`)
                    .join(', ')}`,
            });
        }

        const edit = row.createEl('button', {
            text: i18n.t('taskTools.editIssue'),
        });
        edit.addEventListener('click', () => this.showLineEditor(row, issue));
    }

    private showLineEditor(row: HTMLElement, issue: TaskIntegrityIssue): void {
        row.querySelector('.tasks-integrity-raw-line-editor')?.remove();
        const editor = row.createDiv({ cls: 'tasks-integrity-raw-line-editor' });
        const textarea = editor.createEl('textarea', {
            attr: { rows: '3', 'aria-label': i18n.t('taskTools.editIssue') },
        });
        textarea.value = this.manualLineChanges.get(issue.task) ?? issue.task.originalMarkdown;
        const save = editor.createEl('button', { text: i18n.t('taskTools.previewChanges') });
        save.addEventListener('click', () => {
            const line = textarea.value.replace(/\r$/, '');
            if (!line.trim() || /[\r\n]/.test(line) || TaskClass.extractTaskComponents(line) === null) {
                this.showStatus('Enter one valid Markdown task line.');
                return;
            }
            try {
                const parsed = TaskClass.parseTaskSignifiers(
                    line,
                    issue.task.taskLocation,
                    DateFallback.fromPath(issue.task.path),
                );
                if (!parsed) {
                    this.showStatus('The edited line is not a task.');
                    return;
                }
                this.manualLineChanges.set(issue.task, line);
                this.showStatus('The task line is queued for preview.');
                editor.remove();
            } catch (error) {
                this.showStatus(error instanceof Error ? error.message : String(error));
            }
        });
    }

    private previewChanges(): void {
        const replacementTasks = new Map<Task, Task>();
        const reservedIds: string[] = [];
        for (const issue of this.issues) {
            if (!this.selectedIssueIds.has(issue.id)) {
                continue;
            }
            const current = replacementTasks.get(issue.task) ?? issue.task;
            const replacement = taskWithSuggestedFix(current, issue, this.params.tasks, reservedIds);
            if (replacement) {
                replacementTasks.set(issue.task, replacement);
            }
        }

        const changesByTask = new Map<Task, string>();
        for (const [task, replacement] of replacementTasks) {
            changesByTask.set(task, replacement.toFileLineString());
        }
        for (const [task, line] of this.manualLineChanges) {
            changesByTask.set(task, line);
        }

        if (changesByTask.size === 0) {
            this.showStatus(i18n.t('taskTools.noChanges'));
            return;
        }

        new TaskLineChangesPreviewModal({
            app: this.app,
            title: i18n.t('taskTools.previewChanges'),
            changes: [...changesByTask].map(([task, line]) => ({ task, line })),
        }).open();
    }

    private showStatus(message: string): void {
        this.statusEl.setText(message);
    }
}

function issueLabelKey(type: TaskIntegrityIssueType): string {
    switch (type) {
        case 'duplicate-id':
            return 'taskTools.duplicateId';
        case 'missing-dependency':
            return 'taskTools.missingDependency';
        case 'date-order':
            return 'taskTools.dateOrderConflict';
        case 'status-date':
            return 'taskTools.statusDateConflict';
        case 'dependency-cycle':
            return 'taskTools.dependencyCycle';
    }
}

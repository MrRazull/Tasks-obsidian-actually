/**
 * @fileoverview UI parts of the Quick Search command implementation.
 * See also `src/Commands/QuickSearchTasks.ts`.
 */

import { type App, Component, MarkdownRenderer, Notice, SuggestModal, setIcon, setTooltip } from 'obsidian';
import type { Task } from '../Task/Task';
import { TASK_FORMATS, getSettings, updateSettings } from '../Config/Settings';
import { TaskLayoutComponent } from '../Layout/TaskLayoutOptions';
import { QuickSearchTaskSearch } from '../lib/QuickSearchTasks';
import { GlobalFilter } from '../Config/GlobalFilter';
import { getTaskLineAndFile } from '../Obsidian/File';
import { i18n } from '../i18n/i18n';
import { TaskModal } from '../Obsidian/TaskModal';
import { DateFallback } from '../DateTime/DateFallback';
import { TaskLineChangesPreviewModal } from '../TaskTools/TaskLineChangesPreviewModal';
import { TaskUpdateModal } from '../TaskTools/TaskUpdateModal';
import { QuickSearchOptionsModal } from './QuickSearchOptionsModal';

interface TaskSearchSuggestionText {
    description: string;
    source: string;
    heading: string;
}

export function taskSearchSuggestionText(
    task: Task,
    source = task.path.split('/').pop() ?? task.path,
): TaskSearchSuggestionText {
    return {
        description: task.descriptionWithoutTags,
        source,
        heading: task.precedingHeader ?? 'No heading',
    };
}

export function taskSearchMetadataText(task: Task): string[] {
    const serializer = TASK_FORMATS.tasksPluginEmoji.taskSerializer;
    const components = [
        TaskLayoutComponent.DueDate,
        TaskLayoutComponent.ScheduledDate,
        TaskLayoutComponent.StartDate,
        TaskLayoutComponent.Priority,
        TaskLayoutComponent.RecurrenceRule,
    ];
    return components
        .map((component) => serializer.componentToString(task, false, component).trim())
        .filter((text) => text !== '');
}

export async function openTaskAtSourceLocation(task: Task, app: App): Promise<void> {
    const result = await getTaskLineAndFile(task, app.vault);
    if (result === undefined) {
        // The source file or task can change after the task cache was last refreshed.
        const message = 'Tasks: Could not open the selected task.\nIt may have changed. Try searching again.';
        console.warn(message);
        new Notice(message);
        return;
    }

    const [line, file] = result;
    try {
        await app.workspace.getLeaf(false).openFile(file, { eState: { line } });
    } catch (error) {
        console.error('Tasks: Could not open task source.', error);
        new Notice('Tasks: Could not open task source.');
    }
}

export class QuickSearchTasksModal extends SuggestModal<Task> {
    private readonly renderComponents: Component[] = [];
    private readonly taskSearch = new QuickSearchTaskSearch();
    private readonly outsideWorkingScope = new Set<Task>();
    private readonly taskSourceLabels = new Map<string, string>();
    private sourceTasks: readonly Task[] | undefined;
    private pendingSettingsSave = Promise.resolve();
    private statusEl: HTMLDivElement | undefined;
    private pendingStatus = '';

    constructor(
        app: App,
        private readonly getTasks: () => Task[],
        private readonly onSaveSettings: () => Promise<void>,
    ) {
        super(app);
        this.updateSearchPrompt(getSettings().quickSearch.includeCompleted);
        this.emptyStateText = i18n.t('quickSearch.initialGuidance');
    }

    public onOpen(): void {
        void super.onOpen();
        this.modalEl.addClass('tasks-quick-search-modal-container');

        const inputContainer = this.inputEl.parentElement ?? this.modalEl;
        const optionsButton = inputContainer.createEl('button', {
            cls: [
                'modal-close-button',
                'mod-raised',
                'clickable-icon',
                'modal-option-button',
                'tasks-quick-search-options-button',
            ],
        });
        optionsButton.type = 'button';
        optionsButton.setAttribute('aria-label', i18n.t('quickSearch.optionsLabel'));
        setIcon(optionsButton, 'settings');
        setTooltip(optionsButton, i18n.t('quickSearch.optionsLabel'));
        optionsButton.onclick = () => {
            new QuickSearchOptionsModal({
                app: this.app,
                settings: getSettings().quickSearch,
                onChange: async (changes) => {
                    const { quickSearch } = updateSettings({ quickSearch: changes });
                    this.updateSearchPrompt(quickSearch.includeCompleted);
                    this.inputEl.dispatchEvent(new Event('input', { bubbles: true }));

                    // Serialize saves so a slow write cannot overwrite a later change.
                    const save = this.pendingSettingsSave.then(() => this.onSaveSettings());
                    this.pendingSettingsSave = save.catch(() => undefined);
                    await save;
                },
            }).open();
        };

        this.statusEl = this.modalEl.createDiv({ cls: 'tasks-quick-search-status' });
        this.statusEl.setAttribute('role', 'status');
        this.updateSearchStatus(this.pendingStatus);
        this.updateSearchStatusFromCurrentQuery();
    }

    private updateSearchPrompt(includeCompleted: boolean): void {
        this.setPlaceholder(
            includeCompleted ? i18n.t('quickSearch.searchAll') : i18n.t('quickSearch.searchIncomplete'),
        );
    }

    public getSuggestions(query: string): Task[] {
        // SuggestModal replaces its result rows for each input event. Release the MarkdownRenderer
        // components owned by the previous rows before creating components for the next results.
        this.unloadRenderComponents();
        const tasks = this.getTasks();
        const result = this.taskSearch.search(tasks, query);
        if (result.results.length > 0) {
            this.updateTaskSourceLabels(tasks);
        }
        this.emptyStateText =
            query.trim() === '' ? i18n.t('quickSearch.initialGuidance') : i18n.t('quickSearch.noResults');
        this.outsideWorkingScope.clear();
        for (const taskResult of result.results) {
            if (taskResult.outsideWorkingScope) {
                this.outsideWorkingScope.add(taskResult.task);
            }
        }
        this.updateSearchStatus(result.globalQueryError ? i18n.t('quickSearch.invalidGlobalQuery') : '');
        return result.results.map((taskResult) => taskResult.task);
    }

    public renderSuggestion(task: Task, el: HTMLElement): void {
        const source = this.taskSourceLabels.get(task.path) ?? task.path.split('/').pop() ?? task.path;
        const suggestion = taskSearchSuggestionText(task, source);
        el.classList.add('tasks-quick-search-result');

        const checkbox = el.createEl('input', {
            type: 'checkbox',
            cls: ['task-list-item-checkbox', 'tasks-quick-search-result-checkbox'],
        });
        checkbox.checked = task.isDone;
        checkbox.tabIndex = -1;
        checkbox.setAttribute('aria-label', `Task status: ${task.status.name}`);

        const description = el.createDiv({ cls: 'tasks-quick-search-result-description' });
        const renderComponent = new Component();
        renderComponent.load();
        this.renderComponents.push(renderComponent);
        const markdown = GlobalFilter.getInstance().removeAsWordFromDependingOnSettings(task.description);
        void MarkdownRenderer.render(this.app, markdown, description, task.path, renderComponent).catch(() => {
            description.textContent = suggestion.description;
        });

        if (this.outsideWorkingScope.has(task)) {
            description.createSpan({
                cls: 'tasks-quick-search-result-scope-badge',
                text: i18n.t('quickSearch.outsideWorkingScope'),
            });
        }

        el.createDiv({
            cls: 'tasks-quick-search-result-location',
            text: `${suggestion.source} · ${suggestion.heading}`,
        });

        el.createDiv({
            cls: 'tasks-quick-search-result-metadata',
            text: taskSearchMetadataText(task).join(' '),
        });

        const actionButtons = el.createDiv({ cls: 'tasks-quick-search-result-actions' });
        const editButton = actionButtons.createEl('button', {
            cls: ['tasks-quick-search-result-edit', 'clickable-icon'],
        });
        editButton.type = 'button';
        editButton.setAttribute('aria-label', i18n.t('quickSearch.editTask'));
        setIcon(editButton, 'pencil');
        editButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.openTaskEditor(task);
        });

        const updateButton = actionButtons.createEl('button', {
            cls: ['tasks-quick-search-result-update', 'clickable-icon'],
        });
        updateButton.type = 'button';
        updateButton.setAttribute('aria-label', i18n.t('quickSearch.appendUpdate'));
        setIcon(updateButton, 'message-square-plus');
        updateButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            new TaskUpdateModal({ app: this.app, task }).open();
        });
    }

    public onChooseSuggestion(task: Task, _evt: MouseEvent | KeyboardEvent): void {
        void openTaskAtSourceLocation(task, this.app);
    }

    public onClose(): void {
        this.unloadRenderComponents();
        super.onClose();
    }

    private unloadRenderComponents(): void {
        this.renderComponents.forEach((component) => component.unload());
        this.renderComponents.length = 0;
    }

    private updateTaskSourceLabels(tasks: readonly Task[]): void {
        if (this.sourceTasks === tasks) {
            return;
        }

        this.sourceTasks = tasks;
        const notePathsByName = new Map<string, Set<string>>();
        for (const task of tasks) {
            const fileName = task.path.split('/').pop() ?? task.path;
            const normalizedFileName = fileName.toLowerCase();
            const paths = notePathsByName.get(normalizedFileName) ?? new Set<string>();
            paths.add(task.path);
            notePathsByName.set(normalizedFileName, paths);
        }

        this.taskSourceLabels.clear();
        for (const task of tasks) {
            const fileName = task.path.split('/').pop() ?? task.path;
            const hasSameNamedNote = (notePathsByName.get(fileName.toLowerCase())?.size ?? 0) > 1;
            this.taskSourceLabels.set(task.path, hasSameNamedNote ? task.path : fileName);
        }
    }

    private updateSearchStatus(message: string): void {
        this.pendingStatus = message;
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = message;
        this.statusEl.classList.toggle('is-hidden', message === '');
    }

    private updateSearchStatusFromCurrentQuery(): void {
        const result = this.taskSearch.search(this.getTasks(), '');
        this.updateSearchStatus(result.globalQueryError ? i18n.t('quickSearch.invalidGlobalQuery') : '');
    }

    private openTaskEditor(task: Task): void {
        new TaskModal({
            app: this.app,
            task,
            allTasks: this.getTasks(),
            onSaveSettings: this.onSaveSettings,
            onSubmit: (updatedTasks) => {
                const tasksToSerialize = DateFallback.removeInferredStatusIfNeeded(task, updatedTasks);
                const [first, ...following] = tasksToSerialize.map((updatedTask) => updatedTask.toFileLineString());
                new TaskLineChangesPreviewModal({
                    app: this.app,
                    title: i18n.t('quickSearch.editTask'),
                    changes: [{ task, line: first, followingLines: following }],
                }).open();
            },
        }).open();
    }
}

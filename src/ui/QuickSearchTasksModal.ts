/**
 * @fileoverview UI parts of the Quick Search command implementation.
 * See also `src/Commands/QuickSearchTasks.ts`.
 */

import { type App, Component, MarkdownRenderer, Notice, Scope, SuggestModal, setIcon, setTooltip } from 'obsidian';
import { standardStatusLabel } from '../Renderer/standardStatusLabel';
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
import { boardActionFor, boardActionLabel, runBoardButton } from './BoardNavigation';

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
        heading: task.precedingHeader ?? i18n.t('quickSearch.noHeading'),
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
        .map((component) => {
            const value = serializer.componentToString(task, false, component).trim();
            if (component !== TaskLayoutComponent.ScheduledDate || !task.scheduledDateIsInferred) return value;
            const date = value || task.scheduledDate?.format('YYYY-MM-DD');
            return date ? `${date} (${i18n.t('quickSearch.inferredDate')})` : '';
        })
        .filter((text) => text !== '');
}

export async function openTaskAtSourceLocation(task: Task, app: App): Promise<void> {
    const result = await getTaskLineAndFile(task, app.vault);
    if (result === undefined) {
        // The source file or task can change after the task cache was last refreshed.
        const message = i18n.t('quickSearch.changedSource');
        console.warn(message);
        new Notice(message);
        return;
    }

    const [line, file] = result;
    try {
        await app.workspace.getLeaf(false).openFile(file, { eState: { line } });
    } catch (error) {
        console.error('Tasks: Could not open task source.', error);
        new Notice(i18n.t('query.toolbar.openSourceFailed'));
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
    private countEl?: HTMLSpanElement;
    private matchCount?: number;

    private readonly focusResultActions = (event: KeyboardEvent) => {
        if (
            event.key !== 'Tab' ||
            event.shiftKey ||
            event.isComposing ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
        )
            return;
        const row =
            this.modalEl.querySelector('.tasks-quick-search-result.is-selected') ??
            this.modalEl.querySelector('.tasks-quick-search-result');
        const action = row?.querySelector<HTMLButtonElement>('.tasks-quick-search-result-actions button:enabled');
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        action.focus();
    };

    constructor(
        app: App,
        private readonly getTasks: () => Task[],
        private readonly onSaveSettings: () => Promise<void>,
    ) {
        super(app);
        // SuggestModal's keymap runs before keydown on result buttons. Give those
        // buttons first refusal so Escape and Enter cannot act on the whole row.
        this.scope = new Scope(this.scope);
        const activeAction = () => {
            const active = this.modalEl.ownerDocument.activeElement;
            return active && this.modalEl.contains(active)
                ? active.closest<HTMLButtonElement>(
                      '.tasks-quick-search-result-actions button, .tasks-quick-search-options-button',
                  )
                : null;
        };
        this.scope.register([], 'Escape', (event) => {
            if (event.isComposing) return;
            if (activeAction()) this.inputEl.focus();
            else this.close();
            return false;
        });
        // A registered key shadows the parent binding even if it returns undefined.
        // Leave Enter to SuggestModal as soon as focus leaves an action.
        this.modalEl.addEventListener('focusin', () => {
            const button = activeAction();
            if (!button) return;
            const enter = this.scope.register([], 'Enter', (event) => {
                if (event.isComposing) return;
                button.click();
                return false;
            });
            button.addEventListener('blur', () => this.scope.unregister(enter), { once: true });
        });
        this.updateSearchPrompt(getSettings().quickSearch.includeCompleted);
        this.emptyStateText = i18n.t('quickSearch.initialGuidance');
    }

    public onOpen(): void {
        void super.onOpen();
        this.modalEl.addClass('tasks-quick-search-modal-container');

        this.inputEl.addEventListener('keydown', this.focusResultActions);
        const footer = this.modalEl.createDiv({ cls: 'tasks-quick-search-footer' });
        const hints = footer.createDiv({ cls: 'tasks-quick-search-hints' });
        this.countEl = hints.createSpan({ cls: 'tasks-quick-search-count' });
        this.countEl.setAttribute('role', 'status');
        this.updateCount();
        hints.createSpan({ cls: 'tasks-quick-search-hint', text: i18n.t('quickSearch.openHint') });
        hints.createSpan({ cls: 'tasks-quick-search-actions-hint', text: i18n.t('quickSearch.actionsHint') });
        const optionsButton = footer.createEl('button', { cls: 'tasks-quick-search-options-button' });
        optionsButton.type = 'button';
        optionsButton.setAttribute('aria-label', i18n.t('quickSearch.optionsLabel'));
        setIcon(optionsButton, 'settings');
        optionsButton.createSpan({ text: i18n.t('quickSearch.optionsShort') });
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
        this.matchCount = query.trim() ? result.results.length : undefined;
        this.updateCount();
        this.updateSearchStatus(result.globalQueryError ? i18n.t('quickSearch.invalidGlobalQuery') : '');
        return result.results.map((taskResult) => taskResult.task);
    }

    public renderSuggestion(task: Task, el: HTMLElement): void {
        const source = this.taskSourceLabels.get(task.path) ?? task.path.split('/').pop() ?? task.path;
        const suggestion = taskSearchSuggestionText(task, source);
        el.classList.add('tasks-quick-search-result');

        const statusLabel = standardStatusLabel(task.status);
        const status = el.createSpan({
            cls: 'tasks-quick-search-result-status',
            text: statusLabel,
        });
        status.classList.toggle('is-done', task.isDone);
        status.title = statusLabel;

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
            text: task.precedingHeader ? suggestion.source + ' · ' + suggestion.heading : suggestion.source,
        });

        el.createDiv({
            cls: 'tasks-quick-search-result-metadata',
            text: taskSearchMetadataText(task).join(' '),
        });

        const actionButtons = el.createDiv({ cls: 'tasks-quick-search-result-actions' });
        actionButtons.addEventListener('keydown', (event) => {
            if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
            const actions = Array.from(actionButtons.querySelectorAll<HTMLButtonElement>('button:enabled'));
            const index = actions.findIndex((button) => button === event.target);
            if (index < 0) return;
            if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey && index === 0)) {
                event.preventDefault();
                event.stopPropagation();
                this.inputEl.focus();
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                event.stopPropagation();
                const offset = event.key === 'ArrowLeft' ? -1 : 1;
                actions[(index + offset + actions.length) % actions.length].focus();
            } else if (event.key === 'Enter' || event.key === ' ') {
                event.stopPropagation();
            }
        });
        const action = boardActionFor(this.app, task);
        if (action) {
            const board = actionButtons.createEl('button', {
                cls: action === 'open' ? 'tasks-quick-search-result-board' : 'tasks-quick-search-result-link-board',
            });
            board.type = 'button';
            const label = boardActionLabel(action);
            board.setAttribute('aria-label', label);
            setTooltip(board, label);
            setIcon(board, action === 'open' ? 'columns-3' : 'link-2');
            board.createSpan({ text: action === 'open' ? i18n.t('query.toolbar.boardShort') : label });
            board.addEventListener('click', async (event) => {
                event.preventDefault();
                event.stopPropagation();
                await runBoardButton(board, this.app, task, action, () => this.close());
            });
        }
        const editButton = actionButtons.createEl('button', {
            cls: 'tasks-quick-search-result-edit',
        });
        editButton.type = 'button';
        editButton.setAttribute('aria-label', i18n.t('quickSearch.editTask'));
        setIcon(editButton, 'pencil');
        editButton.createSpan({ text: i18n.t('query.toolbar.editShort') });
        editButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.openTaskEditor(task);
        });

        const updateButton = actionButtons.createEl('button', {
            cls: 'tasks-quick-search-result-update',
        });
        updateButton.type = 'button';
        updateButton.setAttribute('aria-label', i18n.t('quickSearch.appendUpdate'));
        setIcon(updateButton, 'message-square-plus');
        updateButton.createSpan({ text: i18n.t('query.toolbar.updateShort') });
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
        this.inputEl?.removeEventListener('keydown', this.focusResultActions);
        this.countEl?.closest('.tasks-quick-search-footer')?.remove();
        this.countEl = undefined;
        this.statusEl?.remove();
        this.statusEl = undefined;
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
        const firstPathByName = new Map<string, string>();
        this.taskSourceLabels.clear();
        for (const { path } of tasks) {
            if (this.taskSourceLabels.has(path)) continue;
            const fileName = path.slice(path.lastIndexOf('/') + 1);
            const key = fileName.toLowerCase();
            const first = firstPathByName.get(key);
            if (first === undefined) {
                firstPathByName.set(key, path);
                this.taskSourceLabels.set(path, fileName);
            } else {
                // Both the first and all subsequent namesakes need full paths.
                this.taskSourceLabels.set(first, first);
                this.taskSourceLabels.set(path, path);
            }
        }
    }

    private updateCount() {
        if (!this.countEl) return;
        this.countEl.textContent =
            this.matchCount === undefined ? '' : i18n.t('quickSearch.matchCount', { total: this.matchCount });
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
            previewDependencies: true,
            onSubmit: (updatedTasks, links = []) => {
                const tasksToSerialize = DateFallback.removeInferredStatusIfNeeded(task, updatedTasks);
                const [first, ...following] = tasksToSerialize.map((updatedTask) => updatedTask.toFileLineString());
                new TaskLineChangesPreviewModal({
                    app: this.app,
                    title: i18n.t('quickSearch.editTask'),
                    changes: [{ task, line: first, followingLines: following }, ...links],
                }).open();
            },
        }).open();
    }
}

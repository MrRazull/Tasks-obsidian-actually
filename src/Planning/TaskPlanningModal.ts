import { type App, type EventRef, Modal, Notice, setIcon } from 'obsidian';
import type { Task } from '../Task/Task';
import { applyTaskLineChanges } from '../Obsidian/TaskLineChanges';
import { openTaskAtSourceLocation } from '../ui/QuickSearchTasksModal';
import { boardActionFor, boardActionLabel, runBoardButton } from '../ui/BoardNavigation';
import { i18n } from '../i18n/i18n';
import { ObsidianLocalStorageProvider } from '../Config/ObsidianLocalStorageProvider';
import { Occurrence } from '../Task/Occurrence';
import { PlanningStorage } from './PlanningStorage';
import {
    type ExistingTaskQuery,
    type PeriodicReview,
    type PlanningState,
    type ReviewScope,
    buildReplanPreview,
    completeReview,
    createReview,
    findExistingTaskQueries,
    getRecurrencePredictions,
    getReplanCandidates,
    getTodayOverview,
    getWaitingQueue,
    matchesReviewScope,
    momentDateString,
    taskLineForRecurrenceOccurrence,
    taskLineWithScheduledDate,
    taskPlanningKey,
} from './PlanningService';
import { planningText } from './locale';

export interface TaskPlanningHost {
    app: App;
    getTasks(): Task[];
}

export class TaskPlanningModal extends Modal {
    private readonly storage: PlanningStorage;
    private readonly host: TaskPlanningHost;
    private state: PlanningState;
    private queries: ExistingTaskQuery[] = [];
    private undoLastChange: (() => Promise<void>) | null = null;
    private mutationNeedsRefresh = false;
    private mutationInProgress = false;
    private awaitingCacheRefresh = false;
    private cacheUpdateVersion = 0;
    private readonly cacheUpdateWaiters = new Set<() => void>();
    private cacheUpdateEventRef: EventRef | null = null;

    constructor(host: TaskPlanningHost) {
        super(host.app);
        this.host = host;
        this.storage = new PlanningStorage(new ObsidianLocalStorageProvider(host.app));
        this.state = this.storage.load();
    }

    public onOpen(): void {
        this.modalEl.addClass('tasks-planning-modal');
        this.setTitle(planningText('title'));
        // Cache updates arrive after task lines are parsed. Refresh from the
        // plugin cache without rescanning vault files for query definitions.
        if (!this.cacheUpdateEventRef) {
            // @ts-expect-error: Tasks publishes this custom workspace event.
            this.cacheUpdateEventRef = this.host.app.workspace.on('obsidian-tasks-plugin:cache-update', () =>
                this.handleCacheUpdate(),
            );
        }
        void this.loadQueriesAndRender();
    }

    public onClose(): void {
        if (this.cacheUpdateEventRef) {
            this.host.app.workspace.offref(this.cacheUpdateEventRef);
            this.cacheUpdateEventRef = null;
        }
    }

    private handleCacheUpdate(): void {
        this.cacheUpdateVersion += 1;
        for (const waiter of [...this.cacheUpdateWaiters]) waiter();
        if (this.awaitingCacheRefresh && !this.mutationInProgress) {
            this.awaitingCacheRefresh = false;
            this.mutationNeedsRefresh = false;
        }
        this.render();
    }

    private waitForCacheUpdate(previousVersion: number): Promise<boolean> {
        if (this.cacheUpdateVersion > previousVersion) return Promise.resolve(true);
        return new Promise((resolve) => {
            const timeout = window.setTimeout(() => {
                this.cacheUpdateWaiters.delete(onUpdate);
                resolve(false);
            }, 1000);
            const onUpdate = () => {
                window.clearTimeout(timeout);
                this.cacheUpdateWaiters.delete(onUpdate);
                resolve(true);
            };
            this.cacheUpdateWaiters.add(onUpdate);
            if (this.cacheUpdateVersion > previousVersion) onUpdate();
        });
    }

    private async loadQueriesAndRender(): Promise<void> {
        try {
            this.queries = await findExistingTaskQueries(this.host.app);
        } catch (error) {
            console.warn('Tasks: Could not read existing task queries.', error);
        }
        this.render();
    }

    private render(): void {
        const content = this.contentEl;
        content.empty();
        const tasks = this.host.getTasks();

        if (this.mutationNeedsRefresh) {
            const refreshNotice = content.createDiv({ cls: 'tasks-planning-refresh-notice' });
            refreshNotice.textContent = planningText('refreshNotice');
        }
        if (this.undoLastChange) {
            const undoButton = this.createButton(planningText('undo'), 'rotate-ccw', () => this.undoLastMutation());
            undoButton.disabled = this.mutationInProgress;
            content.appendChild(undoButton);
        }

        this.renderToday(tasks);
        this.renderWaiting(tasks);
        this.renderReplan(tasks);
        this.renderReviews(tasks);
        this.renderRecurring(tasks);
    }

    private renderToday(tasks: Task[]): void {
        const overview = getTodayOverview(tasks);
        const section = this.createSection(planningText('today'));
        this.renderTaskGroup(section, planningText('due'), overview.due);
        this.renderTaskGroup(section, planningText('scheduled'), overview.scheduled);
        this.renderTaskGroup(section, planningText('dependencyFollowUp'), overview.dependencyFollowUp);
    }

    private renderWaiting(tasks: Task[]): void {
        const section = this.createSection(planningText('waiting'));
        const waiting = getWaitingQueue(tasks);
        if (waiting.length === 0) {
            this.createTextElement(section, 'p', planningText('noTasks'), 'tasks-planning-empty');
            return;
        }

        for (const item of waiting) {
            const row = section.createDiv({ cls: 'tasks-planning-waiting-row' });
            row.createDiv({ text: item.task.descriptionWithoutTags, cls: 'tasks-planning-task-name' });
            for (const chain of item.chains) {
                const parts = [item.task, ...chain].map((task) => task.descriptionWithoutTags);
                row.createDiv({
                    text: `${planningText('dependencyChain')}: ${parts.join(' → ')}`,
                    cls: 'tasks-planning-muted',
                });
            }
            if (item.missingDependencyIds.length > 0) {
                row.createDiv({
                    text: `${planningText('missingDependency')}: ${item.missingDependencyIds.join(', ')}`,
                    cls: 'tasks-planning-warning',
                });
            }
            this.appendTaskMetadata(row, item.task);
            this.appendNavigation(row, item.task);
        }
    }

    private renderReplan(tasks: Task[]): void {
        const section = this.createSection(planningText('replan'));
        const candidates = getReplanCandidates(tasks);
        if (candidates.length === 0) {
            this.createTextElement(section, 'p', planningText('noTasks'), 'tasks-planning-empty');
            return;
        }

        const dateField = this.createInput(section, 'date', planningText('targetDate'));
        dateField.value = window.moment().format('YYYY-MM-DD');
        const selectedKeys = new Set<string>();
        const candidateList = section.createDiv({ cls: 'tasks-planning-select-list' });
        for (const task of candidates) {
            const label = candidateList.createEl('label', { cls: 'tasks-planning-select-row' });
            const checkbox = this.createInput(label, 'checkbox', planningText('apply'));
            checkbox.addEventListener('change', () => {
                const key = taskPlanningKey(task);
                if (checkbox.checked) selectedKeys.add(key);
                else selectedKeys.delete(key);
                preview.empty();
            });
            label.createSpan({ text: `${task.descriptionWithoutTags} · ${momentDateString(task.scheduledDate)}` });
        }

        const preview = section.createDiv({ cls: 'tasks-planning-preview' });
        dateField.addEventListener('input', () => preview.empty());
        const previewButton = this.createButton(planningText('reviewPreview'), 'eye', () => {
            preview.empty();
            const targetDate = dateField.value;
            const selected = candidates.filter((task) => selectedKeys.has(taskPlanningKey(task)));
            const items = buildReplanPreview(selected, targetDate);
            if (items.length === 0) {
                this.createTextElement(preview, 'p', planningText('noSelection'), 'tasks-planning-warning');
                return;
            }
            const conflicts = items.filter((item) => item.dueConflict).length;
            for (const item of items) {
                const row = preview.createDiv({ cls: 'tasks-planning-preview-row' });
                row.createDiv({ text: item.task.descriptionWithoutTags, cls: 'tasks-planning-task-name' });
                row.createDiv({ text: `${item.currentDate} → ${item.newDate}`, cls: 'tasks-planning-muted' });
                if (item.dueConflict)
                    row.createDiv({ text: planningText('dueConflict'), cls: 'tasks-planning-warning' });
            }
            if (conflicts > 0) {
                this.createTextElement(
                    preview,
                    'p',
                    planningText('dueConflictCount', { count: conflicts }),
                    'tasks-planning-warning',
                );
            }
            const confirmation =
                conflicts > 0 ? preview.createEl('label', { cls: 'tasks-planning-confirmation' }) : null;
            let confirmed = conflicts === 0;
            if (confirmation) {
                const checkbox = this.createInput(confirmation, 'checkbox', planningText('conflictConfirmation'));
                confirmation.createSpan({ text: planningText('conflictConfirmation') });
                checkbox.addEventListener('change', () => {
                    confirmed = checkbox.checked;
                    applyButton.disabled = !confirmed;
                });
            }
            const applyButton = this.createButton(
                conflicts > 0 ? planningText('applyAnyway') : planningText('apply'),
                'check',
                () =>
                    this.applyReplan(
                        items.map((item) => item.task),
                        targetDate,
                    ),
            );
            applyButton.disabled = !confirmed || this.mutationNeedsRefresh || this.mutationInProgress;
            preview.appendChild(applyButton);
        });
        previewButton.disabled = this.mutationNeedsRefresh || this.mutationInProgress;
        section.appendChild(previewButton);
    }

    private async applyReplan(tasks: Task[], date: string): Promise<void> {
        const changes = tasks
            .map((task) => ({ task, line: taskLineWithScheduledDate(task, date) }))
            .filter((change): change is { task: Task; line: string } => change.line !== null);
        await this.applyChanges(changes);
    }

    private renderReviews(tasks: Task[]): void {
        const section = this.createSection(planningText('reviews'));
        for (const review of this.state.reviews) this.renderReview(section, review, tasks);
        this.renderReviewForm(section);
    }

    private renderReview(section: HTMLElement, review: PeriodicReview, tasks: Task[]): void {
        const row = section.createDiv({ cls: 'tasks-planning-review-row' });
        this.createTextElement(row, 'strong', review.name);
        row.createDiv({ text: `${planningText('scope')}: ${this.reviewScopeLabel(review.scope)}` });
        row.createDiv({
            text: `${planningText('nextReview')}: ${review.nextDate}${review.lastCompletedDate ? ` · ${planningText('lastCompleted')}: ${review.lastCompletedDate}` : ''}`,
            cls: 'tasks-planning-muted',
        });
        const matches = matchesReviewScope(review, tasks, this.host.app);
        row.createDiv({
            text: matches.error ?? planningText('reviewMatches', { count: matches.tasks.length }),
            cls: matches.error ? 'tasks-planning-warning' : 'tasks-planning-muted',
        });
        if (review.nextDate <= window.moment().format('YYYY-MM-DD')) {
            row.createDiv({ text: planningText('reviewDue'), cls: 'tasks-planning-warning' });
        } else {
            row.createDiv({ text: planningText('notDue'), cls: 'tasks-planning-muted' });
        }
        const completeButton = this.createButton(planningText('completeReview'), 'check', () => {
            this.state = {
                ...this.state,
                reviews: this.state.reviews.map((candidate) =>
                    candidate.id === review.id ? completeReview(candidate, window.moment()) : candidate,
                ),
            };
            this.storage.save(this.state);
            this.render();
        });
        row.appendChild(completeButton);
        row.appendChild(
            this.createButton(planningText('deleteReview'), 'trash', () => {
                this.state = {
                    ...this.state,
                    reviews: this.state.reviews.filter((candidate) => candidate.id !== review.id),
                };
                this.storage.save(this.state);
                this.render();
            }),
        );
    }

    private renderReviewForm(section: HTMLElement): void {
        const form = section.createDiv({ cls: 'tasks-planning-review-form' });
        const name = this.createTextInput(form, planningText('reviewName'), 'text');
        const scopeKind = form.createEl('select');
        scopeKind.setAttribute('aria-label', planningText('scope'));
        const scopeOptions: Array<{ value: ReviewScope['kind']; label: string }> = [
            { value: 'folder', label: planningText('folder') },
            { value: 'tag', label: planningText('tag') },
            { value: 'query', label: planningText('existingQuery') },
        ];
        for (const option of scopeOptions) {
            const optionElement = scopeKind.createEl('option');
            optionElement.textContent = option.label;
            optionElement.value = option.value;
        }

        const scopeValue = this.createTextInput(form, planningText('scopeValue'), 'text');
        const querySelect = form.createEl('select');
        querySelect.setAttribute('aria-label', planningText('chooseQuery'));
        const queryPlaceholder = querySelect.createEl('option');
        queryPlaceholder.textContent = planningText('chooseQuery');
        queryPlaceholder.value = '';
        for (const query of this.queries) {
            const option = querySelect.createEl('option');
            option.textContent = query.label;
            option.value = query.id;
        }
        const interval = this.createTextInput(form, planningText('interval'), 'text');
        interval.value = 'every month';
        this.createTextElement(form, 'small', planningText('intervalHint'), 'tasks-planning-muted');
        const firstDate = this.createTextInput(form, planningText('firstReviewDate'), 'date');
        firstDate.value = window.moment().format('YYYY-MM-DD');
        const error = form.createDiv({ cls: 'tasks-planning-warning' });

        const updateScopeControls = () => {
            const useQuery = scopeKind.value === 'query';
            querySelect.hidden = !useQuery;
            scopeValue.hidden = useQuery;
            scopeValue.placeholder = scopeKind.value === 'tag' ? '#tag' : 'Folder/Subfolder';
        };
        scopeKind.addEventListener('change', updateScopeControls);
        querySelect.hidden = true;

        const addButton = this.createButton(planningText('addReview'), 'plus', () => {
            const scope: ReviewScope | null =
                scopeKind.value === 'query'
                    ? (() => {
                          const query = this.queries.find((candidate) => candidate.id === querySelect.value);
                          return query
                              ? { kind: 'query', value: query.source, path: query.path, label: query.label }
                              : null;
                      })()
                    : { kind: scopeKind.value as 'folder' | 'tag', value: scopeValue.value };
            if (!scope) {
                error.textContent = planningText('invalidReview');
                return;
            }
            const review = createReview({
                name: name.value,
                scope,
                interval: interval.value,
                firstDate: firstDate.value,
            });
            if (!review) {
                error.textContent = planningText('invalidReview');
                return;
            }
            this.state = { ...this.state, reviews: [...this.state.reviews, review] };
            this.storage.save(this.state);
            this.render();
        });
        addButton.disabled = this.mutationNeedsRefresh || this.mutationInProgress;
        form.appendChild(addButton);
        updateScopeControls();
    }

    private renderRecurring(tasks: Task[]): void {
        const section = this.createSection(planningText('recurring'));
        const recurringTasks = tasks.filter((task) => task.isRecurring);
        if (recurringTasks.length === 0) {
            this.createTextElement(section, 'p', planningText('noTasks'), 'tasks-planning-empty');
            return;
        }

        this.createTextElement(section, 'h4', planningText('recordedInstances'));
        for (const task of recurringTasks) {
            const row = section.createDiv({ cls: 'tasks-planning-recurring-row' });
            row.createDiv({ text: task.descriptionWithoutTags, cls: 'tasks-planning-task-name' });
            row.createDiv({
                text: `${task.path} · ${planningText('recurrence')}: ${task.recurrenceRule}`,
                cls: 'tasks-planning-muted',
            });
            this.appendNavigation(row, task);
            if (!task.isDone && task.recurrence) this.renderRecurrenceActions(row, task);
        }

        this.createTextElement(section, 'h4', planningText('calendarPredictions'));
        this.createTextElement(section, 'p', planningText('predictionHint'), 'tasks-planning-muted');
        for (const prediction of getRecurrencePredictions(recurringTasks)) {
            const row = section.createDiv({ cls: 'tasks-planning-prediction-row' });
            row.createDiv({ text: prediction.task.descriptionWithoutTags, cls: 'tasks-planning-task-name' });
            const isCompletionBased = /\swhen done$/i.test(prediction.task.recurrenceRule);
            const occurrence = isCompletionBased ? prediction.afterCompletion : prediction.nextOccurrence;
            const label = isCompletionBased ? planningText('afterCompletion') : planningText('predictedEntry');
            row.createDiv({ text: `${label}: ${this.occurrenceDateText(occurrence)}`, cls: 'tasks-planning-muted' });
        }
    }

    private renderRecurrenceActions(row: HTMLElement, task: Task): void {
        const skipButton = this.createButton(planningText('skipOne'), 'skip-forward', () => {
            const occurrence = task.recurrence?.next(window.moment()) ?? null;
            const line = taskLineForRecurrenceOccurrence(task, occurrence);
            if (line) void this.applyChanges([{ task, line }]);
        });
        skipButton.disabled = this.mutationNeedsRefresh || this.mutationInProgress;
        row.appendChild(skipButton);

        const pauseDate = this.createInput(row, 'date', planningText('pauseThrough'));
        pauseDate.value = window.moment().format('YYYY-MM-DD');
        const pauseButton = this.createButton(planningText('pauseThrough'), 'pause', () => {
            if (!window.moment(pauseDate.value, 'YYYY-MM-DD', true).isValid()) return;
            const occurrence =
                task.recurrence?.nextAfterDate(window.moment(pauseDate.value, 'YYYY-MM-DD', true)) ?? null;
            const line = taskLineForRecurrenceOccurrence(task, occurrence);
            if (line) void this.applyChanges([{ task, line }]);
        });
        pauseButton.disabled = this.mutationNeedsRefresh || this.mutationInProgress;
        row.appendChild(pauseButton);
    }

    private occurrenceDateText(occurrence: Occurrence | null): string {
        if (!occurrence) return planningText('noFutureOccurrence');
        const date = occurrence.dueDate ?? occurrence.scheduledDate ?? occurrence.startDate;
        return date?.format('YYYY-MM-DD') ?? planningText('noFutureOccurrence');
    }

    private async applyChanges(changes: Array<{ task: Task; line: string }>): Promise<void> {
        if (this.mutationNeedsRefresh || this.mutationInProgress || changes.length === 0) return;
        const previousVersion = this.cacheUpdateVersion;
        this.mutationInProgress = true;
        this.mutationNeedsRefresh = true;
        this.awaitingCacheRefresh = true;
        this.render();
        try {
            this.undoLastChange = await applyTaskLineChanges(this.host.app, changes);
            this.mutationInProgress = false;
            const cacheUpdated = await this.waitForCacheUpdate(previousVersion);
            if (cacheUpdated) {
                this.awaitingCacheRefresh = false;
                this.mutationNeedsRefresh = false;
            }
            new Notice(planningText('saved'));
            this.render();
        } catch (error) {
            this.mutationInProgress = false;
            this.awaitingCacheRefresh = false;
            this.mutationNeedsRefresh = false;
            this.render();
            new Notice(error instanceof Error ? error.message : String(error), 10000);
        }
    }

    private async undoLastMutation(): Promise<void> {
        if (!this.undoLastChange || this.mutationInProgress) return;
        const previousVersion = this.cacheUpdateVersion;
        this.mutationInProgress = true;
        this.mutationNeedsRefresh = true;
        this.awaitingCacheRefresh = true;
        this.render();
        try {
            await this.undoLastChange();
            this.undoLastChange = null;
            this.mutationInProgress = false;
            const cacheUpdated = await this.waitForCacheUpdate(previousVersion);
            if (cacheUpdated) {
                this.awaitingCacheRefresh = false;
                this.mutationNeedsRefresh = false;
            }
            new Notice(planningText('undone'));
            this.render();
        } catch (error) {
            this.mutationInProgress = false;
            this.awaitingCacheRefresh = false;
            this.mutationNeedsRefresh = false;
            this.render();
            new Notice(error instanceof Error ? error.message : String(error), 10000);
        }
    }

    private createSection(title: string): HTMLElement {
        const section = this.contentEl.createDiv({ cls: 'tasks-planning-section' });
        this.createTextElement(section, 'h3', title);
        return section;
    }

    private renderTaskGroup(parent: HTMLElement, title: string, tasks: Task[]): void {
        const group = parent.createDiv({ cls: 'tasks-planning-group' });
        this.createTextElement(group, 'h4', title);
        if (tasks.length === 0) {
            this.createTextElement(group, 'p', planningText('noTasks'), 'tasks-planning-empty');
            return;
        }
        for (const task of tasks) {
            const row = group.createDiv({ cls: 'tasks-planning-task-row' });
            row.createDiv({ text: task.descriptionWithoutTags, cls: 'tasks-planning-task-name' });
            this.appendTaskMetadata(row, task);
            this.appendNavigation(row, task);
        }
    }

    private appendTaskMetadata(row: HTMLElement, task: Task): void {
        const details: string[] = [task.path];
        if (task.dueDate) details.push(`${planningText('dueDate')}: ${task.dueDate.format('YYYY-MM-DD')}`);
        if (task.scheduledDate) {
            const inferred = task.scheduledDateIsInferred ? ` (${i18n.t('quickSearch.inferredDate')})` : '';
            details.push(`${planningText('scheduledDate')}: ${task.scheduledDate.format('YYYY-MM-DD')}${inferred}`);
        }
        row.createDiv({ text: details.join(' · '), cls: 'tasks-planning-muted' });
    }

    private appendNavigation(row: HTMLElement, task: Task): void {
        const actions = row.createDiv({ cls: 'tasks-planning-navigation' });
        actions.appendChild(
            this.createButton(planningText('openTask'), 'file-text', () => {
                void openTaskAtSourceLocation(task, this.host.app);
            }),
        );
        const action = boardActionFor(this.host.app, task);
        if (!action) return;
        const board = this.createButton(boardActionLabel(action), action === 'open' ? 'columns-3' : 'link-2', () =>
            runBoardButton(board, this.host.app, task, action, () => this.close()),
        );
        board.classList.add(action === 'open' ? 'tasks-planning-board' : 'tasks-planning-link-board');
        actions.appendChild(board);
    }

    private createButton(label: string, icon: string, onClick: () => void | Promise<void>): HTMLButtonElement {
        const button = this.contentEl.createEl('button');
        button.type = 'button';
        button.className = 'tasks-planning-button';
        button.setAttribute('aria-label', label);
        setIcon(button, icon);
        const labelElement = button.createSpan();
        labelElement.textContent = label;
        button.appendChild(labelElement);
        button.addEventListener('click', () => {
            void onClick();
        });
        return button;
    }

    private createTextInput(parent: HTMLElement, label: string, type: string): HTMLInputElement {
        const wrapper = parent.createDiv({ cls: 'tasks-planning-field' });
        this.createTextElement(wrapper, 'label', label);
        return this.createInput(wrapper, type, label);
    }

    private createInput(parent: HTMLElement, type: string, ariaLabel: string): HTMLInputElement {
        const input = parent.createEl('input');
        input.type = type;
        input.setAttribute('type', type);
        input.setAttribute('aria-label', ariaLabel);
        return input;
    }

    private createTextElement<K extends keyof HTMLElementTagNameMap>(
        parent: HTMLElement,
        tag: K,
        text: string,
        cls?: string,
    ): HTMLElementTagNameMap[K] {
        const element = parent.createEl(tag, cls ? { cls } : undefined);
        element.textContent = text;
        return element;
    }

    private reviewScopeLabel(scope: ReviewScope): string {
        switch (scope.kind) {
            case 'folder':
                return `${planningText('folder')}: ${scope.value || '/'}`;
            case 'tag':
                return `${planningText('tag')}: ${scope.value}`;
            case 'query':
                return `${planningText('existingQuery')}: ${scope.label}`;
        }
    }
}

export function openTaskPlanningModal(host: TaskPlanningHost): void {
    new TaskPlanningModal(host).open();
}

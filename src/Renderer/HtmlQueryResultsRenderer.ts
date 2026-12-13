import { type App, type Component, Menu, type TFile, setIcon } from 'obsidian';
import { getSettings } from '../Config/Settings';
import { getDateFieldToPostpone, shouldShowPostponeButton } from '../DateTime/Postponer';
import { TasksDate } from '../DateTime/TasksDate';
import type { IQuery } from '../IQuery';
import { QueryLayout } from '../Layout/QueryLayout';
import { TaskLayout } from '../Layout/TaskLayout';
import type { GroupDisplayHeading } from '../Query/Group/GroupDisplayHeading';
import type { QueryResult } from '../Query/QueryResult';
import type { TasksFile } from '../Scripting/TasksFile';
import type { ListItem } from '../Task/ListItem';
import type { Task } from '../Task/Task';
import { boardActionFor, boardActionLabel, runBoardAction } from '../ui/BoardNavigation';
import { PostponeMenu } from '../ui/Menus/PostponeMenu';
import { showMenu } from '../ui/Menus/TaskEditingMenu';
import { TaskUpdateModal } from '../TaskTools/TaskUpdateModal';
import { i18n } from '../i18n/i18n';
import type { BacklinksEventHandler, EditButtonClickHandler } from './QueryResultsRenderer';
import { QueryResultsRendererBase } from './QueryResultsRendererBase';
import { TaskLineRenderer, type TextRenderer } from './TaskLineRenderer';

/**
 * Represent the parameters required for rendering a query with {@link QueryResultsRenderer}.
 *
 * This interface contains all the necessary properties and handlers to manage
 * and display query results such as tasks, markdown files, and certain event handlers
 * for user interactions, like handling backlinks and editing tasks.
 */
export interface HTMLQueryRendererParameters {
    allTasks: () => Task[];
    allMarkdownFiles: () => TFile[];
    backlinksClickHandler: BacklinksEventHandler;
    backlinksMousedownHandler: BacklinksEventHandler;
    openTaskSource?: (task: Task, file: TFile) => Promise<void>;
    editTaskPencilClickHandler: EditButtonClickHandler;
}

/**
 * HTML-specific implementation of {@link QueryResultsRendererBase} abstract class.
 *
 * @example
 *   this.htmlRenderer.content = content;
 *   await this.htmlRenderer.renderQuery(state, tasks);
 */
export class HtmlQueryResultsRenderer extends QueryResultsRendererBase {
    // Renders the group heading in this class:
    protected readonly renderMarkdown;
    protected readonly obsidianComponent: Component | null;
    protected readonly obsidianApp: App;

    private readonly taskLineRenderer: TaskLineRenderer;

    // createDiv() and createEl() create dummy elements that must be overwritten later
    // with the values of elements that will be rendered
    public content: HTMLDivElement = createDiv();
    private readonly ulElementStack: HTMLUListElement[] = [];
    protected lastLIElement: HTMLLIElement = createEl('li');

    private readonly htmlQueryRendererParameters: HTMLQueryRendererParameters;

    constructor(
        renderMarkdown: (
            app: App,
            markdown: string,
            el: HTMLElement,
            sourcePath: string,
            component: Component,
        ) => Promise<void>,
        obsidianComponent: Component | null,
        obsidianApp: App,
        textRenderer: TextRenderer,
        htmlQueryRendererParameters: HTMLQueryRendererParameters,
        source: string,
        tasksFile: TasksFile,
        query: IQuery,
    ) {
        super(source, tasksFile, query);

        this.renderMarkdown = renderMarkdown;
        this.obsidianComponent = obsidianComponent;
        this.obsidianApp = obsidianApp;
        this.htmlQueryRendererParameters = htmlQueryRendererParameters;

        this.taskLineRenderer = new TaskLineRenderer({
            textRenderer: textRenderer,
            obsidianApp: obsidianApp,
            obsidianComponent: obsidianComponent,
            taskLayoutOptions: query.taskLayoutOptions,
            queryLayoutOptions: query.queryLayoutOptions,
        });
    }

    private duplicateNames?: Set<string>;
    public hasDescriptionFilter = false;
    public hasDisplayLimit = false;
    public renderedTaskCount = 0;

    protected beginRender(): void {
        this.duplicateNames = undefined;
        this.renderedTaskCount = 0;
    }

    protected renderSearchResultsHeader(queryResult: QueryResult): void {
        if (getSettings().searchResults.taskCountLocation === 'top') {
            this.addTaskCount(queryResult);
        }
    }

    protected renderSearchResultsFooter(queryResult: QueryResult): void {
        if (getSettings().searchResults.taskCountLocation !== 'top') {
            this.addTaskCount(queryResult);
        }
    }

    protected renderErrorMessage(errorMessage: string): void {
        const container = this.content.createDiv();
        const pre = container.createEl('pre');
        pre.textContent = `Tasks query: ${errorMessage}`;
    }

    protected renderLoadingMessage(): void {
        this.content.textContent = 'Loading Tasks ...';
    }

    protected renderExplanation(explanation: string | null) {
        const explanationsBlock = this.content.createEl('pre');
        explanationsBlock.classList.add('plugin-tasks-query-explanation');
        explanationsBlock.textContent = explanation;
    }

    protected beginTaskList(): void {
        const isFirstTaskListInContainer = this.ulElementStack.length === 0;
        const taskListContainer = isFirstTaskListInContainer ? this.content : this.lastLIElement;
        const taskList = taskListContainer.createEl('ul');

        taskList.classList.add(
            'contains-task-list',
            'plugin-tasks-query-result',
            ...new TaskLayout(this.query.taskLayoutOptions).generateHiddenClasses(),
            ...new QueryLayout(this.query.queryLayoutOptions).getHiddenClasses(),
        );

        const groupingAttribute = this.getGroupingAttribute();
        if (groupingAttribute && groupingAttribute.length > 0) {
            taskList.dataset.taskGroupBy = groupingAttribute;
        }

        this.ulElementStack.push(taskList);
    }

    protected endTaskList(): void {
        this.ulElementStack.pop();
    }

    protected beginListItem(): void {
        const taskList = this.currentULElement();
        this.lastLIElement = taskList.createEl('li');
    }

    protected async addListItem(listItem: ListItem, listItemIndex: number): Promise<void> {
        await this.taskLineRenderer.renderListItem(this.lastLIElement, listItem, listItemIndex);
    }

    protected async addTask(task: Task, taskIndex: number): Promise<void> {
        this.renderedTaskCount++;
        const isFilenameUnique = this.isFilenameUnique(task);
        const listItem = this.lastLIElement;

        this.extendTaskBehaviour(listItem, task);

        await this.taskLineRenderer.renderTaskLine({
            li: listItem,
            task,
            taskIndex,
            isTaskInQueryFile: this.filePath === task.path,
            isFilenameUnique,
        });

        const openTaskSource = this.htmlQueryRendererParameters.openTaskSource;
        if (openTaskSource && task.taskLocation.hasKnownPath) {
            // Embedded result views use the same source lookup even if backlinks are hidden.
            const file = this.obsidianApp.vault.getFileByPath(task.path);
            if (file) {
                listItem.setAttribute('data-tasks-open-source', '');
                listItem.setAttribute('data-tasks-source-label', task.path);
                listItem.addEventListener('tasks:open-source', (event) => {
                    if (event.target === listItem) void openTaskSource(task, file);
                });
            }
        }

        // Remove all footnotes. They don't re-appear in another document.
        const footnotes = listItem.querySelectorAll('[data-footnote-id]');
        footnotes.forEach((footnote) => footnote.remove());

        const extrasSpan = listItem.createSpan();
        extrasSpan.classList.add('task-extras');

        if (!this.query.queryLayoutOptions.hideUrgency) {
            this.addUrgency(extrasSpan, task);
        }

        const shortMode = this.query.queryLayoutOptions.shortMode;

        // hide backlink when `hide backlinks` is set
        // or when `hide nested backlinks` is set and the task is nested
        const isNested = this.nestingLevel > 0;
        const hideBacklink =
            this.query.queryLayoutOptions.hideBacklinks ||
            (this.query.queryLayoutOptions.hideNestedBacklinks && isNested);

        if (!hideBacklink) {
            this.addBacklinks(extrasSpan, task, shortMode, isFilenameUnique);
        }

        if (!this.query.queryLayoutOptions.hideEditButton) {
            this.addEditButton(extrasSpan, task);
            this.addUpdateButton(extrasSpan, task);
        }

        const canPostpone = !this.query.queryLayoutOptions.hidePostponeButton && shouldShowPostponeButton(task);
        const postpone = canPostpone ? this.addPostponeButton(extrasSpan, task, shortMode) : undefined;
        if (canPostpone || !this.query.queryLayoutOptions.hideEditButton) {
            this.addCompactActions(extrasSpan, task, postpone);
        }

        this.currentULElement().appendChild(listItem);
    }

    protected extendTaskBehaviour(_listItem: HTMLLIElement, _task: Task) {}

    private addEditButton(listItem: HTMLElement, task: Task) {
        const editTaskPencil = this.createActionButton(listItem, 'tasks-edit', i18n.t('quickSearch.editTask'));

        setIcon(editTaskPencil, 'pencil');
        editTaskPencil.createSpan({ text: i18n.t('query.toolbar.editShort') });
        editTaskPencil.addEventListener('click', (event: MouseEvent) => {
            event.preventDefault();
            this.htmlQueryRendererParameters.editTaskPencilClickHandler(
                event,
                task,
                this.htmlQueryRendererParameters.allTasks(),
            );
        });
    }

    private addUpdateButton(listItem: HTMLElement, task: Task) {
        const update = this.createActionButton(listItem, 'tasks-add-update', i18n.t('quickSearch.appendUpdate'));
        setIcon(update, 'message-square-plus');
        update.createSpan({ text: i18n.t('query.toolbar.updateShort') });
        update.addEventListener('click', (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            new TaskUpdateModal({ app: this.obsidianApp, task }).open();
        });
    }

    private createActionButton(listItem: HTMLElement, className: string, label: string): HTMLAnchorElement {
        const button = listItem.createEl('a');
        button.classList.add(className);
        button.href = '#';
        button.title = label;
        button.setAttribute('role', 'button');
        button.setAttribute('aria-label', label);
        button.addEventListener('keydown', (event: KeyboardEvent) => {
            if (event.key === ' ' && !event.isComposing) {
                event.preventDefault();
                if (!event.repeat) button.click();
            }
        });
        return button;
    }

    private addUrgency(listItem: HTMLElement, task: Task) {
        const text = new Intl.NumberFormat().format(task.urgency);
        const span = listItem.createSpan();
        span.textContent = text;
        span.classList.add('tasks-urgency');
    }

    protected async addGroupHeading(group: GroupDisplayHeading, groupTaskCountText: string): Promise<void> {
        // Headings nested to 2 or more levels are all displayed with 'h6:
        let header: keyof HTMLElementTagNameMap = 'h6';
        if (group.nestingLevel === 0) {
            header = 'h4';
        } else if (group.nestingLevel === 1) {
            header = 'h5';
        }

        const headerEl = this.content.createEl(header);
        headerEl.classList.add('tasks-group-heading');

        await this.renderGroupHeadingText(headerEl, group.displayName);

        if (groupTaskCountText !== '') {
            this.appendGroupTaskCount(headerEl, groupTaskCountText);
        }
    }

    private async renderGroupHeadingText(container: HTMLElement, displayName: string): Promise<void> {
        // In tests, we write plain text directly instead of using Obsidian's Markdown renderer.
        if (this.obsidianComponent === null) {
            container.textContent = 'For test purposes: ' + displayName;
            return;
        }

        await this.renderMarkdown(
            this.obsidianApp,
            displayName,
            container,
            this.tasksFile.path,
            this.obsidianComponent,
        );
    }

    private appendGroupTaskCount(headerEl: HTMLElement, groupTaskCountText: string): void {
        const countSpan = createSpan();
        countSpan.classList.add('tasks-group-count');
        countSpan.textContent = groupTaskCountText;

        // Obsidian's Markdown renderer usually wraps heading text in a single <p>.
        // Append the count inside that paragraph so it stays on the same line.
        const onlyChild = headerEl.firstElementChild;
        if (headerEl.childElementCount === 1 && onlyChild instanceof HTMLParagraphElement) {
            onlyChild.append(' ');
            onlyChild.appendChild(countSpan);
            return;
        }

        // Fall back to appending directly to the heading element.
        headerEl.append(' ');
        headerEl.appendChild(countSpan);
    }

    private addBacklinks(listItem: HTMLElement, task: Task, shortMode: boolean, isFilenameUnique: boolean | undefined) {
        const backLink = listItem.createSpan();
        backLink.classList.add('tasks-backlink');

        if (!shortMode) {
            backLink.append(' (');
        }

        const link = backLink.createEl('a');

        link.rel = 'noopener';
        link.target = '_blank';
        link.href = task.path || '#';
        link.classList.add('internal-link');
        if (shortMode) {
            link.classList.add('internal-link-short-mode');
        }

        let linkText: string;
        if (shortMode) {
            linkText = i18n.t('query.toolbar.sourceShort');
            const source = task.taskLocation.precedingHeader
                ? `${task.path} > ${task.taskLocation.precedingHeader}`
                : task.path;
            link.setAttribute('aria-label', i18n.t('quickSearch.openTaskSource', { source }));
            link.title = source;
            link.dataset.tooltip = source;
            link.addEventListener('focus', () => this.positionSourceTooltip(link));
            link.addEventListener('blur', () => {
                link.style.removeProperty('--tasks-source-tooltip-left');
                link.style.removeProperty('--tasks-source-tooltip-top');
                link.style.removeProperty('--tasks-source-tooltip-max-width');
                link.style.removeProperty('--tasks-source-tooltip-max-height');
            });
        } else {
            linkText = task.getLinkText({ isFilenameUnique }) ?? '';
        }

        if (shortMode) {
            setIcon(link, 'file-text');
            link.createSpan({ text: linkText });
        } else {
            link.text = linkText;
        }

        // Go to the line the task is defined at
        link.addEventListener('click', async (ev: MouseEvent) => {
            // Prevent the href fallback synchronously; the handler may await vault lookup first.
            ev.preventDefault();
            await this.htmlQueryRendererParameters.backlinksClickHandler(ev, task);
        });

        link.addEventListener('mousedown', async (ev: MouseEvent) => {
            await this.htmlQueryRendererParameters.backlinksMousedownHandler(ev, task);
        });

        if (!shortMode) {
            backLink.append(')');
        }
    }

    private addPostponeButton(listItem: HTMLElement, task: Task, shortMode: boolean) {
        const amount = 1;
        const timeUnit = 'day';
        const dateField = getDateFieldToPostpone(task);
        const dateFieldName = dateField ? i18n.t(`taskFields.${dateField.replace(/Date$/, '')}`) : '';
        const button = this.createActionButton(
            listItem,
            'tasks-postpone',
            i18n.t('quickSearch.postponeTask', { dateField: dateFieldName }),
        );
        setIcon(button, 'calendar-plus');
        button.createSpan({ text: dateFieldName + ' ' + i18n.t('query.toolbar.postponeShort') });
        button.title = this.postponeLabel(task) + ' · ' + i18n.t('query.toolbar.postponeHint');
        if (shortMode) {
            button.classList.add('tasks-postpone-short-mode');
        }

        button.addEventListener('click', async (ev: MouseEvent) => {
            ev.preventDefault(); // suppress the default click behavior
            ev.stopPropagation(); // suppress further event propagation
            await PostponeMenu.postponeOnClickCallback(button, task, amount, timeUnit);
        });

        /** Open a context menu on right-click.
         */
        button.addEventListener('contextmenu', async (ev: MouseEvent) => {
            showMenu(ev, new PostponeMenu(button, task));
        });
        return button;
    }

    private postponeLabel(task: Task) {
        const field = getDateFieldToPostpone(task);
        if (!field) return '';
        const date = task[field];
        return i18n.t('query.toolbar.changeDate', {
            field: i18n.t('taskFields.' + field.replace(/Date$/, '')),
            from: date?.format('YYYY-MM-DD'),
            to: new TasksDate(date).postpone('day', 1).format('YYYY-MM-DD'),
        });
    }

    private addCompactActions(parent: HTMLElement, task: Task, postpone?: HTMLAnchorElement) {
        const button = this.createActionButton(parent, 'tasks-more-actions', i18n.t('query.toolbar.moreActions'));
        if (!this.query.queryLayoutOptions.hideEditButton && boardActionFor(this.obsidianApp, task)) {
            button.classList.add('tasks-more-with-board');
        }
        button.setAttribute('aria-haspopup', 'menu');
        setIcon(button, 'ellipsis');
        button.createSpan({ text: i18n.t('query.toolbar.moreActions') });
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const menu = new Menu();
            const { left: x, bottom: y } = button.getBoundingClientRect();
            const restoreFocus = () => {
                const active = button.ownerDocument.activeElement;
                if (button.isConnected && !active?.closest('.modal-container')) button.focus({ preventScroll: true });
            };
            const field = getDateFieldToPostpone(task);
            if (postpone && field && !postpone.classList.contains('tasks-no-pointer-events')) {
                const label = this.postponeLabel(task);
                menu.addItem((item) =>
                    item.setTitle(label).onClick(() => {
                        // A change of date or configured field while the menu is open needs a fresh preview.
                        if (field === getDateFieldToPostpone(task) && label === this.postponeLabel(task))
                            postpone.click();
                    }),
                );
                const fieldName = i18n.t('taskFields.' + field.replace(/Date$/, ''));
                menu.addItem((item) =>
                    item.setTitle(i18n.t('query.toolbar.moreIntervals', { field: fieldName })).onClick(() => {
                        const intervals = new PostponeMenu(postpone, task);
                        intervals.onHide(restoreFocus);
                        intervals.showAtPosition({ x, y });
                    }),
                );
            }
            if (!this.query.queryLayoutOptions.hideEditButton) {
                menu.addItem((item) =>
                    item.setTitle(i18n.t('quickSearch.appendUpdate')).onClick(() => {
                        new TaskUpdateModal({ app: this.obsidianApp, task }).open();
                    }),
                );
            }
            // A linked note may have kept its existing block ID, so no rerender was needed.
            const boardAction = !this.query.queryLayoutOptions.hideEditButton && boardActionFor(this.obsidianApp, task);
            if (boardAction) {
                menu.addItem((item) =>
                    item.setTitle(boardActionLabel(boardAction)).onClick(() => {
                        void runBoardAction(this.obsidianApp, task, boardAction);
                    }),
                );
            }
            menu.onHide(restoreFocus);
            menu.showAtPosition({ x, y });
        });
    }

    private positionSourceTooltip(link: HTMLAnchorElement): void {
        const ownerDocument = link.ownerDocument;
        const ownerWindow = ownerDocument.defaultView;
        const pane = link.closest<HTMLElement>(
            '.workspace-leaf-content, .view-content, .markdown-preview-view, .markdown-source-view',
        );
        const paneRect = pane?.getBoundingClientRect();
        const anchorRect = link.getBoundingClientRect();
        const viewportWidth = ownerWindow?.innerWidth || ownerDocument.documentElement.clientWidth;
        const viewportHeight = ownerWindow?.innerHeight || ownerDocument.documentElement.clientHeight;
        const paneLeft = Math.max(0, paneRect?.left ?? 0);
        const paneRight = Math.min(viewportWidth, paneRect?.right ?? viewportWidth);
        const paneTop = Math.max(0, paneRect?.top ?? 0);
        const paneBottom = Math.min(viewportHeight, paneRect?.bottom ?? viewportHeight);
        const gutter = 8;
        const maxWidth = Math.max(0, Math.min(384, paneRight - paneLeft - 2 * gutter));
        const left = Math.max(paneLeft + gutter, Math.min(anchorRect.left, paneRight - maxWidth - gutter));
        const estimatedTooltipHeight = Math.min(128, Math.max(48, maxWidth / 2));
        const below = anchorRect.bottom + gutter;
        const top =
            below + estimatedTooltipHeight <= paneBottom - gutter
                ? below
                : Math.max(paneTop + gutter, anchorRect.top - estimatedTooltipHeight - gutter);

        link.style.setProperty('--tasks-source-tooltip-left', `${left}px`);
        link.style.setProperty('--tasks-source-tooltip-top', `${top}px`);
        link.style.setProperty('--tasks-source-tooltip-max-width', `${maxWidth}px`);
        link.style.setProperty(
            '--tasks-source-tooltip-max-height',
            `${Math.max(0, paneBottom - paneTop - 2 * gutter)}px`,
        );
    }

    private addTaskCount(queryResult: QueryResult) {
        if (!this.query.queryLayoutOptions.hideTaskCount) {
            const taskCount = this.content.createDiv();
            taskCount.classList.add('task-count');
            if (this.hasDescriptionFilter && this.hasDisplayLimit) {
                taskCount.textContent = i18n.t('query.toolbar.beforeLimit', {
                    total: queryResult.totalTasksCountBeforeLimit,
                });
            } else {
                const shown = queryResult.totalTasksCount;
                const total = queryResult.totalTasksCountBeforeLimit;
                taskCount.textContent =
                    !this.hasDescriptionFilter && shown !== total
                        ? i18n.t('query.toolbar.totalShown', { shown, total })
                        : i18n.t('query.toolbar.totalTasks', { total: shown });
            }
        }
    }

    private isFilenameUnique(task: Task): boolean | undefined {
        const filename = task.filename;
        if (filename === null) return undefined;
        if (!this.duplicateNames) {
            const seen = new Set<string>();
            this.duplicateNames = new Set<string>();
            for (const { basename } of this.htmlQueryRendererParameters.allMarkdownFiles()) {
                if (seen.has(basename)) this.duplicateNames.add(basename);
                else seen.add(basename);
            }
        }
        return !this.duplicateNames.has(filename);
    }

    private getGroupingAttribute() {
        const groupingRules: string[] = [];
        for (const group of this.query.grouping) {
            groupingRules.push(group.property);
        }
        return groupingRules.join(',');
    }

    private currentULElement(): HTMLUListElement {
        return this.ulElementStack[this.ulElementStack.length - 1];
    }
}

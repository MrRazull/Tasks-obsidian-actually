import { type App, type Component, type TFile, setIcon } from 'obsidian';
import { getSettings } from '../Config/Settings';
import { getDateFieldToPostpone, postponeButtonTitle, shouldShowPostponeButton } from '../DateTime/Postponer';
import type { IQuery } from '../IQuery';
import { QueryLayout } from '../Layout/QueryLayout';
import { TaskLayout } from '../Layout/TaskLayout';
import type { GroupDisplayHeading } from '../Query/Group/GroupDisplayHeading';
import type { QueryResult } from '../Query/QueryResult';
import type { TasksFile } from '../Scripting/TasksFile';
import type { ListItem } from '../Task/ListItem';
import type { Task } from '../Task/Task';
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

    protected beginRender(): void {
        return;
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
        const isFilenameUnique = this.isFilenameUnique({ task }, this.htmlQueryRendererParameters.allMarkdownFiles());
        const listItem = this.lastLIElement;

        this.extendTaskBehaviour(listItem, task);

        await this.taskLineRenderer.renderTaskLine({
            li: listItem,
            task,
            taskIndex,
            isTaskInQueryFile: this.filePath === task.path,
            isFilenameUnique,
        });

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

        if (!this.query.queryLayoutOptions.hidePostponeButton && shouldShowPostponeButton(task)) {
            this.addPostponeButton(extrasSpan, task, shortMode);
        }

        this.currentULElement().appendChild(listItem);
    }

    protected extendTaskBehaviour(_listItem: HTMLLIElement, _task: Task) {}

    private addEditButton(listItem: HTMLElement, task: Task) {
        const editTaskPencil = this.createActionButton(listItem, 'tasks-edit', i18n.t('quickSearch.editTask'));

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
            if (event.key === ' ') {
                event.preventDefault();
                button.click();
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
            linkText = ' 🔗';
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

        link.text = linkText;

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
        button.title = postponeButtonTitle(task, amount, timeUnit);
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
            taskCount.textContent = queryResult.totalTasksCountDisplayText();
        }
    }

    private isFilenameUnique({ task }: { task: Task }, allMarkdownFiles: TFile[]): boolean | undefined {
        // Will match the filename without extension (the file's "basename").
        const filenameMatch = task.path.match(/([^/]*)\..+$/i);
        if (filenameMatch === null) {
            return undefined;
        }

        const filename = filenameMatch[1];
        const allFilesWithSameName = allMarkdownFiles.filter((file: TFile) => {
            if (file.basename === filename) {
                // Found a file with the same name (it might actually be the same file, but we'll take that into account later.)
                return true;
            }
        });

        return allFilesWithSameName.length < 2;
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

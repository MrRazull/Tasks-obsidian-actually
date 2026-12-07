import { type App, type Component, Notice, debounce, setIcon, setTooltip } from 'obsidian';
import { GlobalQuery } from '../Config/GlobalQuery';
import type { IQuery } from '../IQuery';
import { i18n } from '../i18n/i18n';
import { PerformanceTracker } from '../lib/PerformanceTracker';
import { State } from '../Obsidian/Cache';
import { DescriptionField } from '../Query/Filter/DescriptionField';
import { Query } from '../Query/Query';
import { getQueryForQueryRenderer } from '../Query/QueryRendererHelper';
import type { QueryResult } from '../Query/QueryResult';
import type { TasksFile } from '../Scripting/TasksFile';
import type { Task } from '../Task/Task';
import { HtmlColumnQueryResultsRenderer } from './HtmlColumnQueryResultsRenderer';
import { type HTMLQueryRendererParameters, HtmlQueryResultsRenderer } from './HtmlQueryResultsRenderer';
import { MarkdownQueryResultsRenderer } from './MarkdownQueryResultsRenderer';
import type { TextRenderer } from './TaskLineRenderer';

export type BacklinksEventHandler = (ev: MouseEvent, task: Task) => Promise<void>;
export type EditButtonClickHandler = (event: MouseEvent, task: Task, allTasks: Task[]) => void;

/**
 * The `QueryResultsRenderer` class is responsible for rendering the results
 * of a query applied to a set of tasks.
 *
 * It handles the construction of task groupings and the application of visual styles.
 */
export class QueryResultsRenderer {
    /**
     * The complete text in the instruction block, such as:
     * ```
     *   not done
     *   short mode
     * ```
     *
     * This does not contain the Global Query from the user's settings.
     * Use {@link getQueryForQueryRenderer} to get this value prefixed with the Global Query.
     */
    public readonly source: string;

    // The path of the file that contains the instruction block, and cached data from that file.
    // This can be updated when the query file's frontmatter is modified.
    // It is up to the caller to determine when to do this though.
    private _tasksFile: TasksFile;

    public query: IQuery;
    protected queryType: string; // whilst there is only one query type, there is no point logging this value
    public queryResult: QueryResult;
    public filteredQueryResult: QueryResult;
    private _filterString: string = '';
    private _filterIsInvalid = false;

    private readonly renderMarkdown: (
        app: App,
        markdown: string,
        el: HTMLElement,
        sourcePath: string,
        component: Component,
    ) => Promise<void>;
    private readonly obsidianComponent: Component | null;
    private readonly obsidianApp: App;
    private readonly textRenderer: TextRenderer;
    private readonly htmlQueryRendererParameters: HTMLQueryRendererParameters;

    constructor(
        className: string,
        source: string,
        tasksFile: TasksFile,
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
    ) {
        this.source = source;
        this._tasksFile = tasksFile;

        // Store empty query result for now
        this.queryResult = new Query('').applyQueryToTasks([]);
        this.filteredQueryResult = this.queryResult;

        // The engine is chosen on the basis of the code block language. Currently,
        // there is only the main engine for the plugin, this allows others to be
        // added later.
        switch (className) {
            case 'block-language-tasks':
                this.query = this.makeQueryFromSourceAndTasksFile();
                this.queryType = 'tasks';
                break;

            default:
                this.query = this.makeQueryFromSourceAndTasksFile();
                this.queryType = 'tasks';
                break;
        }

        this.renderMarkdown = renderMarkdown;
        this.obsidianComponent = obsidianComponent;
        this.obsidianApp = obsidianApp;
        this.textRenderer = textRenderer;
        this.htmlQueryRendererParameters = htmlQueryRendererParameters;
    }

    public get filterString(): string {
        return this._filterString;
    }

    private makeQueryFromSourceAndTasksFile() {
        return getQueryForQueryRenderer(this.source, GlobalQuery.getInstance(), this.tasksFile);
    }

    public get tasksFile(): TasksFile {
        return this._tasksFile;
    }

    /**
     * Reload the query with new file information, such as to update query placeholders.
     * @param newFile
     */
    public setTasksFile(newFile: TasksFile) {
        this._tasksFile = newFile;
        this.rereadQueryFromFile();
    }

    /**
     * Reads the query from the source file and tasks file.
     *
     * This is for when some change in the vault invalidates the current
     * Query object, and so it needs to be reloaded.
     *
     * For example, the user edited their Tasks plugin settings in some
     * way that changes how the query is interpreted, such as changing a
     * 'presets' definition.
     */
    public rereadQueryFromFile() {
        this.query = this.makeQueryFromSourceAndTasksFile();
    }

    public get filePath(): string | undefined {
        return this.tasksFile.path;
    }

    public async render(state: State, tasks: Task[], content: HTMLDivElement) {
        this.performSearch(tasks);
        this.addToolbar(content);
        if (this.shouldShowFilterEmptyState()) {
            this.addFilterEmptyState(content);
            return;
        }
        await this.renderQueryResult(state, this.filteredQueryResult, content);
    }

    private performSearch(tasks: Task[]) {
        const measureSearch = new PerformanceTracker(`Search: ${this.query.queryId} - ${this.filePath}`);
        measureSearch.start();
        this.queryResult = this.query.applyQueryToTasks(tasks);
        this.filterResults();
        measureSearch.finish();
    }

    private async renderQueryResult(state: State, queryResult: QueryResult, content: HTMLDivElement) {
        const measureRender = new PerformanceTracker(`Render: ${this.query.queryId} - ${this.filePath}`);
        measureRender.start();

        const htmlRenderer =
            this.query.viewLayoutOptions.viewMode === 'columns'
                ? new HtmlColumnQueryResultsRenderer(
                      this.renderMarkdown,
                      this.obsidianComponent,
                      this.obsidianApp,
                      this.textRenderer,
                      this.htmlQueryRendererParameters,
                      this.source,
                      this.tasksFile,
                      this.query,
                  )
                : new HtmlQueryResultsRenderer(
                      this.renderMarkdown,
                      this.obsidianComponent,
                      this.obsidianApp,
                      this.textRenderer,
                      this.htmlQueryRendererParameters,
                      this.source,
                      this.tasksFile,
                      this.query,
                  );
        htmlRenderer.content = content;
        await htmlRenderer.renderQuery(state, queryResult);
        measureRender.finish();
    }

    private addToolbar(content: HTMLDivElement) {
        if (this.query.queryLayoutOptions.hideToolbar) {
            return;
        }

        const toolbar = content.createDiv();
        toolbar.classList.add('plugin-tasks-toolbar');
        const searchBox = this.addSearchBox(toolbar, content);
        this.addCopyButton(toolbar, searchBox);
    }

    private addSearchBox(toolbar: HTMLDivElement, content: HTMLDivElement) {
        const label = toolbar.createEl('label');
        setIcon(label, 'lucide-filter');
        const searchBox = label.createEl('input');
        searchBox.type = 'text';
        searchBox.value = this._filterString;
        const filterResultsLabel = i18n.t('query.toolbar.filterResults');
        searchBox.placeholder = i18n.t('query.toolbar.filterByDescription');
        searchBox.setAttribute('aria-label', filterResultsLabel);
        setTooltip(searchBox, filterResultsLabel);

        const clearButton = toolbar.createEl('button');
        clearButton.classList.add('plugin-tasks-toolbar-clear-filter');
        clearButton.type = 'button';
        setIcon(clearButton, 'lucide-x');
        const clearFilterLabel = i18n.t('query.toolbar.clearFilter');
        clearButton.setAttribute('aria-label', clearFilterLabel);
        setTooltip(clearButton, clearFilterLabel);

        const feedback = toolbar.createSpan();
        feedback.classList.add('plugin-tasks-toolbar-filter-status');
        feedback.setAttribute('aria-live', 'polite');
        clearButton.hidden = searchBox.value === '';

        searchBox.addEventListener('input', () => {
            clearButton.hidden = searchBox.value === '';
            searchBox.removeAttribute('aria-invalid');
            feedback.removeAttribute('role');
            feedback.setAttribute('aria-live', 'polite');
            feedback.textContent = '';
        });
        const doSearch = async () => {
            const filterString = searchBox.value;
            await this.applySearchBoxFilterAndRerender(filterString, content);
        };
        searchBox.addEventListener('input', debounce(doSearch, 500, true));

        clearButton.addEventListener('click', () => {
            searchBox.value = '';
            void this.applySearchBoxFilterAndRerender('', content).then(() => searchBox.focus());
        });

        this.updateFilterToolbarState(content);
        return searchBox;
    }

    public async applySearchBoxFilterAndRerender(filterString: string, content: HTMLDivElement) {
        this._filterString = filterString;

        this.filterResults();
        this.updateFilterToolbarState(content);

        // We want to retain the Toolbar, to not lose the cursor position in the search string.
        // But we need to delete any pre-existing headings, tasks and task count.
        // The following while loop relies on the Toolbar being the first element.
        while (content.firstElementChild !== content.lastElementChild) {
            const lastChild = content.lastChild;
            if (lastChild === null) {
                break;
            }

            lastChild.remove();
        }

        if (this.shouldShowFilterEmptyState()) {
            this.addFilterEmptyState(content);
            return;
        }

        await this.renderQueryResult(State.Warm, this.filteredQueryResult, content);
    }

    private filterResults() {
        const filteredResult = this.resultsMatchingFilter(this._filterString);
        this._filterIsInvalid = filteredResult === null;
        this.filteredQueryResult = filteredResult ?? this.queryResult;
    }

    private resultsMatchingFilter(filterString: string): QueryResult | null {
        if (filterString === '') {
            // Preserve the original groups and counts while the toolbar filter is empty.
            return this.queryResult;
        }

        // The DescriptionField parser accepts one line and would silently truncate the input.
        if (/[\r\n\u2028\u2029]/.test(filterString)) {
            return null;
        }

        const { filter } = new DescriptionField().createFilterOrErrorMessage('description includes ' + filterString);
        return filter ? this.queryResult.applyFilter(filter) : null;
    }

    private updateFilterToolbarState(content: HTMLDivElement): void {
        const searchBox = content.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
        const clearButton = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-clear-filter');
        const feedback = content.querySelector<HTMLSpanElement>('.plugin-tasks-toolbar-filter-status');
        if (!searchBox || !clearButton || !feedback) {
            return;
        }

        clearButton.hidden = searchBox.value === '';
        if (this._filterIsInvalid) {
            searchBox.setAttribute('aria-invalid', 'true');
            feedback.setAttribute('role', 'alert');
            feedback.removeAttribute('aria-live');
            feedback.textContent = i18n.t('query.toolbar.filterInvalid');
            return;
        }

        searchBox.removeAttribute('aria-invalid');
        feedback.setAttribute('aria-live', 'polite');
        feedback.setAttribute('role', 'status');
        const shownTaskCount = this.queryResult.totalTasksCount;
        if (this._filterString !== '' && (shownTaskCount > 0 || this.queryResult.totalTasksCountBeforeLimit > 0)) {
            feedback.textContent = i18n.t('query.toolbar.matchesAmongShown', {
                matches: this.filteredQueryResult.totalTasksCount,
                shown: shownTaskCount,
            });
        } else {
            feedback.textContent = '';
        }
    }

    private shouldShowFilterEmptyState(): boolean {
        return (
            this._filterString !== '' &&
            !this._filterIsInvalid &&
            this.queryResult.totalTasksCount > 0 &&
            this.filteredQueryResult.totalTasksCount === 0
        );
    }

    private addFilterEmptyState(content: HTMLDivElement): void {
        content.createDiv({
            cls: 'plugin-tasks-filter-empty',
            text: i18n.t('query.toolbar.filterNoMatches'),
        });
    }

    private addCopyButton(toolbar: HTMLDivElement, searchBox: HTMLInputElement) {
        const copyButton = toolbar.createEl('button');
        copyButton.classList.add('plugin-tasks-toolbar-copy-results');
        setIcon(copyButton, 'lucide-copy');
        const copyResultsLabel = i18n.t('query.toolbar.copyResults');
        setTooltip(copyButton, copyResultsLabel);
        copyButton.setAttribute('aria-label', copyResultsLabel);
        copyButton.addEventListener('click', async () => {
            const result = this.resultsMatchingFilter(searchBox.value);
            const feedback = toolbar.querySelector<HTMLSpanElement>('.plugin-tasks-toolbar-filter-status');
            if (result === null) {
                searchBox.setAttribute('aria-invalid', 'true');
                feedback?.setAttribute('role', 'alert');
                feedback?.removeAttribute('aria-live');
                if (feedback) {
                    feedback.textContent = i18n.t('query.toolbar.invalidFilter');
                }
                return;
            }

            searchBox.removeAttribute('aria-invalid');
            try {
                const markdownRenderer = await this.renderResultsAsMarkdown(result);
                await navigator.clipboard.writeText(markdownRenderer.markdown);
                new Notice(i18n.t('query.toolbar.copied', { count: markdownRenderer.taskCount }));
            } catch {
                new Notice(i18n.t('query.toolbar.copyFailed'));
            }
        });
    }

    public async resultsAsMarkdown() {
        const markdownRenderer = await this.renderResultsAsMarkdown(this.filteredQueryResult);
        return markdownRenderer.markdown;
    }

    private async renderResultsAsMarkdown(result: QueryResult) {
        const markdownRenderer = new MarkdownQueryResultsRenderer(this.source, this.tasksFile, this.query);

        await markdownRenderer.renderQuery(State.Warm, result);
        return markdownRenderer;
    }
}

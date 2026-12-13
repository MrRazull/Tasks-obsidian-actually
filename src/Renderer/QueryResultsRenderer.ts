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
    private includeBeforeLimit = false;
    private activeContent?: HTMLDivElement;
    // The toolbar text can be newer than the committed result during its debounce.
    private draftFilter?: string;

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
        const previousInput = this.activeContent?.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
        this.activeContent = content;
        if (this.draftFilter !== undefined) this._filterString = this.draftFilter;
        this.performSearch(tasks);
        this.addToolbar(content);
        if (this.shouldShowFilterEmptyState()) {
            this.addFilterEmptyState(content);
        } else {
            await this.renderQueryResult(state, this.filteredQueryResult, content);
        }

        // If a refresh landed while typing, move the caret with the toolbar.
        if (
            previousInput &&
            previousInput.ownerDocument.activeElement === previousInput &&
            this.activeContent === content
        ) {
            const input = content.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
            input?.focus({ preventScroll: true });
            input?.setSelectionRange(
                previousInput.selectionStart,
                previousInput.selectionEnd,
                previousInput.selectionDirection ?? undefined,
            );
        }
    }

    private performSearch(tasks: Task[]) {
        const measureSearch = new PerformanceTracker(`Search: ${this.query.queryId} - ${this.filePath}`);
        measureSearch.start();
        this.queryResult = this.query.applyQueryToTasks(tasks);
        if (!this.queryResult.beforeLimit) this.includeBeforeLimit = false;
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
        htmlRenderer.hasDescriptionFilter = this._filterString !== '' && !this._filterIsInvalid;
        htmlRenderer.hasDisplayLimit = !!this.queryResult.beforeLimit;
        await htmlRenderer.renderQuery(state, queryResult);
        if (queryResult === this.filteredQueryResult && htmlRenderer.hasDescriptionFilter) {
            // A tree can include unmatched children, and a task may occur in multiple groups.
            this.setCopyLabel(content, htmlRenderer.renderedTaskCount);
        }
        measureRender.finish();
        return htmlRenderer.renderedTaskCount;
    }

    private addToolbar(content: HTMLDivElement) {
        if (this.query.queryLayoutOptions.hideToolbar) {
            return;
        }

        const toolbar = content.createDiv();
        toolbar.classList.add('plugin-tasks-toolbar');
        const searchBox = this.addSearchBox(toolbar, content);
        this.addCopyButton(toolbar, searchBox);
        this.updateFilterToolbarState(content);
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

        const scope = this.queryResult.beforeLimit ? toolbar.createEl('button') : undefined;
        if (scope) {
            scope.type = 'button';
            scope.classList.add('plugin-tasks-toolbar-scope');
        }
        const feedback = toolbar.createSpan();
        feedback.classList.add('plugin-tasks-toolbar-filter-status');
        feedback.setAttribute('aria-live', 'polite');
        clearButton.hidden = searchBox.value === '';

        searchBox.addEventListener('input', () => {
            this.draftFilter = searchBox.value;
            // While a new list is rendering, the focused toolbar can still be the old one.
            if (content !== this.activeContent) {
                const current = this.activeContent?.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
                if (current) {
                    current.value = searchBox.value;
                    current.dispatchEvent(new Event('input'));
                }
                return;
            }
            clearButton.hidden = searchBox.value === '';
            searchBox.removeAttribute('aria-invalid');
            feedback.removeAttribute('role');
            feedback.setAttribute('aria-live', 'polite');
            feedback.textContent = '';
            this.setCopyLabel(content);
            if (scope) scope.hidden = !searchBox.value.trim();
            if (!searchBox.value) this.includeBeforeLimit = false;
        });
        const doSearch = async () => {
            if (content !== this.activeContent) return;
            const filterString = searchBox.value;
            await this.applySearchBoxFilterAndRerender(filterString, content);
        };
        const delayedSearch = debounce(doSearch, 500, true);
        searchBox.addEventListener('input', delayedSearch);
        searchBox.addEventListener('keydown', (event) => {
            if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
            if (event.key === 'Escape' && searchBox.value) {
                event.preventDefault();
                event.stopPropagation();
                clearButton.click();
            } else if (event.key === 'Enter') {
                event.preventDefault();
                event.stopPropagation();
                delayedSearch.cancel();
                void doSearch();
            }
        });
        scope?.addEventListener('click', () => {
            delayedSearch.cancel();
            this.includeBeforeLimit = !this.includeBeforeLimit;
            void doSearch();
        });

        clearButton.addEventListener('click', () => {
            delayedSearch.cancel();
            searchBox.value = '';
            if (content !== this.activeContent) {
                searchBox.dispatchEvent(new Event('input'));
                return;
            }
            void this.applySearchBoxFilterAndRerender('', content).then(() => searchBox.focus());
        });

        return searchBox;
    }

    public async applySearchBoxFilterAndRerender(filterString: string, content: HTMLDivElement) {
        this._filterString = filterString;
        this.draftFilter = filterString;
        if (!filterString || !this.queryResult.beforeLimit) this.includeBeforeLimit = false;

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

        // Filter changes may overlap while a Markdown component is awaiting work.
        // Build each list in isolation and publish only the current result.
        const result = this.filteredQueryResult;
        const staging = content.cloneNode(false) as HTMLDivElement;
        const copiedRows = await this.renderQueryResult(State.Warm, result, staging);
        if (result === this.filteredQueryResult) {
            while (staging.firstChild) content.appendChild(staging.firstChild);
            const input = content.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
            if (input && filterString && !this._filterIsInvalid) {
                this.setCopyLabel(content, copiedRows);
            }
        }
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
        if (!filter) return null;
        try {
            return this.queryResult.applyFilter(filter, this.includeBeforeLimit);
        } catch {
            // A custom grouper can fail on a task that was originally beyond the limit.
            // Never copy unfiltered data as a fallback.
            return null;
        }
    }

    private updateFilterToolbarState(content: HTMLDivElement): void {
        const searchBox = content.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input');
        const clearButton = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-clear-filter');
        const feedback = content.querySelector<HTMLSpanElement>('.plugin-tasks-toolbar-filter-status');
        if (!searchBox || !clearButton || !feedback) {
            return;
        }

        clearButton.hidden = searchBox.value === '';
        const scope = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-scope');
        if (scope) {
            scope.hidden = !searchBox.value.trim();
            scope.textContent = i18n.t(
                this.includeBeforeLimit ? 'query.toolbar.searchShownOnly' : 'query.toolbar.searchBeforeLimit',
            );
        }
        this.setCopyLabel(content);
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
        const total = this.queryResult.totalTasksCountBeforeLimit;
        const shown = this.queryResult.totalTasksCount;
        const matches = this.filteredQueryResult.totalTasksCount;
        feedback.textContent = '';
        if (!this._filterString || !total || this.query.queryLayoutOptions.hideTaskCount) return;
        feedback.textContent = this.includeBeforeLimit
            ? i18n.t('query.toolbar.matchesBeforeLimit', { matches, total })
            : i18n.t('query.toolbar.matchesAmongShown', { matches, shown });
        if (this.queryResult.beforeLimit && !this.includeBeforeLimit) {
            feedback.textContent += ' · ' + i18n.t('query.toolbar.beforeLimit', { total });
        }
    }

    private setCopyLabel(content: HTMLDivElement, total?: number) {
        const button = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-copy-results');
        if (!button) return;
        const label =
            total !== undefined && !this.query.queryLayoutOptions.hideTaskCount
                ? i18n.t('query.toolbar.copyCount', { total })
                : i18n.t('query.toolbar.copyResults');
        const caption = button.querySelector('.tasks-copy-caption');
        if (caption) {
            const count = total !== undefined && !this.query.queryLayoutOptions.hideTaskCount ? ' · ' + total : '';
            caption.textContent = i18n.t('query.toolbar.copyShort') + count;
        }
        if (button.getAttribute('aria-label') === label) return;
        button.setAttribute('aria-label', label);
        setTooltip(button, label);
    }

    private shouldShowFilterEmptyState(): boolean {
        return (
            this._filterString !== '' &&
            !this._filterIsInvalid &&
            this.queryResult.totalTasksCountBeforeLimit > 0 &&
            this.filteredQueryResult.totalTasksCount === 0
        );
    }

    private addFilterEmptyState(content: HTMLDivElement): void {
        this.setCopyLabel(content, 0);
        content.createDiv({
            cls: 'plugin-tasks-filter-empty',
            text: i18n.t(
                this.includeBeforeLimit ? 'query.toolbar.noMatchesBeforeLimit' : 'query.toolbar.filterNoMatches',
            ),
        });
    }

    private addCopyButton(toolbar: HTMLDivElement, searchBox: HTMLInputElement) {
        const copyButton = toolbar.createEl('button');
        copyButton.classList.add('plugin-tasks-toolbar-copy-results');
        copyButton.type = 'button';
        setIcon(copyButton, 'lucide-copy');
        copyButton.createSpan({ cls: 'tasks-copy-caption', text: i18n.t('query.toolbar.copyShort') });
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

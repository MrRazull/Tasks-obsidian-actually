import {
    type CachedMetadata,
    type Debouncer,
    type EventRef,
    type MarkdownPostProcessorContext,
    MarkdownRenderChild,
    MarkdownRenderer,
    type TAbstractFile,
    TFile,
    debounce,
} from 'obsidian';
import { App, Keymap, Notice } from 'obsidian';
import { i18n } from '../i18n/i18n';
import { GlobalQuery } from '../Config/GlobalQuery';
import { getQueryForQueryRenderer } from '../Query/QueryRendererHelper';
import type TasksPlugin from '../main';
import type { State } from '../Obsidian/Cache';
import { getTaskLineAndFile, getUnambiguousTaskSourceLine, replaceTaskWithTasks } from '../Obsidian/File';
import { TaskModal } from '../Obsidian/TaskModal';
import type { TasksEvents } from '../Obsidian/TasksEvents';
import { TasksFile } from '../Scripting/TasksFile';
import { DateFallback } from '../DateTime/DateFallback';
import type { Task } from '../Task/Task';
import { addBuilderToResults } from '../ui/TaskQueryBuilder';
import { type BacklinksEventHandler, type EditButtonClickHandler, QueryResultsRenderer } from './QueryResultsRenderer';
import { TaskLineRenderer } from './TaskLineRenderer';

type RenderParams = { tasks: Task[]; state: State };

/**
 * `QueryRenderer` is responsible for rendering queries in Markdown code blocks
 * annotated with the 'tasks' processor.
 *
 * It manages the initialization of query rendering related tasks, processing metadata,
 * and adding rendered content to the DOM.
 */
export class QueryRenderer {
    private readonly app: App;
    private readonly plugin: TasksPlugin;
    private readonly events: TasksEvents;

    constructor({ plugin, events }: { plugin: TasksPlugin; events: TasksEvents }) {
        this.app = plugin.app;
        this.plugin = plugin;
        this.events = events;

        plugin.registerMarkdownCodeBlockProcessor('tasks', (source, el, ctx) => {
            plugin.app.workspace.onLayoutReady(async () => {
                await this.addQueryRenderChild(source, el, ctx);
            });
        });
    }

    public addQueryRenderChild = this._addQueryRenderChild.bind(this);

    private async _addQueryRenderChild(source: string, element: HTMLElement, context: MarkdownPostProcessorContext) {
        // Issues with this first implementation of accessing properties in query files:
        //  - If the file was created in the last second or two, any CachedMetadata is probably
        //    not yet available, so empty.
        //  - Multi-line properties are supported, but they cannot contain
        //    continuation lines.
        const app = this.app;
        const filePath = context.sourcePath;
        const tasksFile = QueryRenderer.getTasksFile(app, filePath);

        const queryRenderChild = new QueryRenderChild({
            app: app,
            plugin: this.plugin,
            events: this.events,
            container: element,
            source,
            tasksFile,
        });
        context.addChild(queryRenderChild);
        queryRenderChild.sectionLine = () => context.getSectionInfo(element)?.lineStart;
        queryRenderChild.load();
    }

    public static getTasksFile(app: App, filePath: string): TasksFile {
        const tFile = app.vault.getFileByPath(filePath);
        let fileCache: CachedMetadata | null = null;
        if (tFile) {
            fileCache = app.metadataCache.getFileCache(tFile);
        }
        return new TasksFile(filePath, fileCache ?? {});
    }
}

/**
 * A class that extends {@link MarkdownRenderChild} to render query results dynamically in Obsidian.
 *
 * This class listens to various Obsidian events such as metadata updates, cache changes, and
 * file renames, and re-renders query results when relevant data changes. It supports dynamic
 * updates, including reloading query results at midnight to ensure accurate relative date queries.
 *
 * The generation of HTML to render task lines is done by {@link QueryResultsRenderer}.
 */
class QueryRenderChild extends MarkdownRenderChild {
    public sectionLine: () => number | undefined = () => undefined;
    private readonly app: App;
    private readonly plugin: TasksPlugin;
    private readonly events: TasksEvents;

    private renderEventRef: EventRef | undefined;
    private reloadSearchResultsEventRef: EventRef | undefined;
    private queryReloadTimeout: number | undefined;

    private isCacheChangedSinceLastRedraw = false;
    private observer: IntersectionObserver | null = null;

    private readonly queryResultsRenderer: QueryResultsRenderer;
    private readonly debouncedRenderFn: Debouncer<[RenderParams], void>;
    private isRendering = false;
    private pendingRender?: RenderParams;
    private frame?: number;
    private disposed = false;

    constructor({
        app,
        plugin,
        events,
        container,
        source,
        tasksFile,
    }: {
        app: App;
        plugin: TasksPlugin;
        events: TasksEvents;
        container: HTMLElement;
        source: string;
        tasksFile: TasksFile;
    }) {
        super(container);

        this.app = app;
        this.plugin = plugin;
        this.events = events;

        this.queryResultsRenderer = new QueryResultsRenderer(
            this.containerEl.className,
            source,
            tasksFile,
            (app, markdown, el, sourcePath, component) =>
                MarkdownRenderer.render(app, markdown, el, sourcePath, component),
            this,
            this.app,
            TaskLineRenderer.obsidianMarkdownRenderer,
            {
                allTasks: () => this.plugin.getTasks(),
                allMarkdownFiles: () => this.app.vault.getMarkdownFiles(),
                backlinksClickHandler: createBacklinksClickHandler(this.app),
                backlinksMousedownHandler: createBacklinksMousedownHandler(this.app),
                openTaskSource: (task, file) => openQueryTaskSource(this.app, task, file),
                editTaskPencilClickHandler: createEditTaskPencilClickHandler(
                    this.app,
                    async () => await this.plugin.saveSettings(),
                ),
            },
        );

        this.queryResultsRenderer.query.debug('[render] QueryRenderChild.constructor() entered');

        this.debouncedRenderFn = debounce((params: RenderParams) => this.render(params), 300, true);
    }

    onload() {
        this.queryResultsRenderer.query.debug('[render] QueryRenderChild.onload() entered');

        // Process the current cache state:
        this.events.triggerRequestCacheUpdate(this.render.bind(this));

        // Listen to future changes:
        this.renderEventRef = this.events.onCacheUpdate(this.render.bind(this));
        this.reloadSearchResultsEventRef = this.events.onReloadOpenSearchResults(this.rereadQueryFromFile.bind(this));

        this.reloadQueryAtMidnight();

        this.registerEvent(
            this.app.metadataCache.on('changed', (sourceFile, _data, fileCache) => {
                const filePath = sourceFile.path;
                if (filePath !== this.queryResultsRenderer.filePath) {
                    // We get notified of edits to all files, and are only interested in the
                    // file where our query is.
                    return;
                }

                this.handleMetadataOrFilePathChange(filePath, fileCache);
            }),
        );

        this.registerEvent(
            this.app.vault.on('rename', (tFile: TAbstractFile, oldPath: string) => {
                if (oldPath !== this.queryResultsRenderer.filePath) {
                    return;
                }

                let fileCache: CachedMetadata | null = null;
                if (tFile && tFile instanceof TFile) {
                    fileCache = this.app.metadataCache.getFileCache(tFile);
                }
                this.handleMetadataOrFilePathChange(tFile.path, fileCache);
            }),
        );

        this.setupVisibilityObserver();
    }

    private setupVisibilityObserver() {
        if (this.observer) {
            return;
        }

        this.observer = new IntersectionObserver(([entry]) => {
            if (!this.containerEl.isShown()) {
                return;
            }

            // entry describes a single visibility change for the specific element we are observing.
            // It is safe to assume `entry.target === this.containerEl` here.
            if (!entry.isIntersecting) {
                return;
            }

            this.queryResultsRenderer.query.debug(
                `[render][observer] Became visible, isCacheChangedSinceLastRedraw:${this.isCacheChangedSinceLastRedraw}`,
            );
            if (this.isCacheChangedSinceLastRedraw) {
                this.queryResultsRenderer.query.debug('[render][observer] ... updating search results');
                this.render({ tasks: this.plugin.getTasks(), state: this.plugin.getState() })
                    .then()
                    .catch((e) => console.error(e));
            }
        });

        this.observer.observe(this.containerEl);
    }

    private handleMetadataOrFilePathChange(filePath: string, fileCache: CachedMetadata | null) {
        const oldTasksFile = this.queryResultsRenderer.tasksFile;
        const newTasksFile = new TasksFile(filePath, fileCache ?? {});

        // Has anything changed which might change the query results?
        const differentPath = oldTasksFile.path !== newTasksFile.path;
        const differentFrontmatter = !oldTasksFile.rawFrontmatterIdenticalTo(newTasksFile);
        const queryNeedsReloading = differentPath || differentFrontmatter;

        if (queryNeedsReloading) {
            this.queryResultsRenderer.setTasksFile(newTasksFile);
            this.events.triggerRequestCacheUpdate(this.render.bind(this));
        }
    }

    onunload() {
        this.queryResultsRenderer.query.debug('[render] QueryRenderChild.onunload() entered');

        if (this.renderEventRef !== undefined) {
            this.events.off(this.renderEventRef);
        }

        if (this.reloadSearchResultsEventRef !== undefined) {
            this.events.off(this.reloadSearchResultsEventRef);
        }

        if (this.queryReloadTimeout !== undefined) {
            window.clearTimeout(this.queryReloadTimeout);
        }

        this.disposed = true;
        this.pendingRender = undefined;
        if (this.frame !== undefined) window.cancelAnimationFrame(this.frame);
        // Cancel any pending debounced renders
        this.debouncedRenderFn.cancel();

        this.observer?.disconnect();
        this.observer = null;
    }

    /**
     * Reloads the query after midnight to update results from relative date queries.
     *
     * For example, the query `due today` changes every day. This makes sure that all query results
     * are re-rendered after midnight every day to ensure up-to-date results without having to
     * reload obsidian. Creating a new query object from the source re-applies the relative dates
     * to "now".
     */
    private reloadQueryAtMidnight(): void {
        const midnight = new Date();
        midnight.setHours(24, 0, 0, 0);
        const now = new Date();

        const millisecondsToMidnight = midnight.getTime() - now.getTime();

        this.queryReloadTimeout = window.setTimeout(() => {
            this.queryResultsRenderer.query = getQueryForQueryRenderer(
                this.queryResultsRenderer.source,
                GlobalQuery.getInstance(),
                this.queryResultsRenderer.tasksFile,
            );
            // Process the current cache state:
            this.events.triggerRequestCacheUpdate(this.render.bind(this));
            this.reloadQueryAtMidnight();
        }, millisecondsToMidnight + 1000); // Add buffer to be sure to run after midnight.
    }

    private debouncedRender(params: RenderParams): void {
        this.debouncedRenderFn(params);
    }

    private async render(params: RenderParams): Promise<void> {
        if (this.disposed) return;
        this.isCacheChangedSinceLastRedraw = true;
        this.pendingRender = params;
        this.scheduleFrame();
    }

    private scheduleFrame() {
        if (this.disposed || this.isRendering || this.frame !== undefined || !this.pendingRender) return;
        this.frame = window.requestAnimationFrame(() => {
            this.frame = undefined;
            void this.flushRender();
        });
    }

    private async flushRender() {
        const params = this.pendingRender;
        this.pendingRender = undefined;
        // Leave hidden content marked dirty: the visibility observer fetches a fresh snapshot.
        if (!params || this.disposed || !this.containerEl.isConnected || !this.containerEl.isShown()) return;
        this.isRendering = true;
        let content: HTMLDivElement | undefined;
        try {
            content = this.containerEl.createDiv();
            await this.queryResultsRenderer.render(params.state, params.tasks, content);
            if (this.disposed || this.pendingRender) {
                content.remove();
                return;
            }
            addBuilderToResults(
                this.plugin,
                content,
                this.queryResultsRenderer.filePath,
                this.queryResultsRenderer.source,
                this.sectionLine,
            );
            this.containerEl.firstChild?.replaceWith(content);
            this.isCacheChangedSinceLastRedraw = false;
        } catch (error) {
            content?.remove();
            console.error('Tasks: Could not render query results.', error);
        } finally {
            // Coalesce updates arriving during asynchronous Markdown rendering into one frame.
            this.isRendering = false;
            this.scheduleFrame();
        }
    }

    private rereadQueryFromFile() {
        this.queryResultsRenderer.rereadQueryFromFile();
        this.isCacheChangedSinceLastRedraw = true;
        this.debouncedRender({ tasks: this.plugin.getTasks(), state: this.plugin.getState() });
    }
}

function createEditTaskPencilClickHandler(app: App, onSaveSettings: () => Promise<void>): EditButtonClickHandler {
    return function editTaskPencilClickHandler(event: MouseEvent, task: Task, allTasks: Task[]) {
        event.preventDefault();

        const onSubmit = async (updatedTasks: Task[]): Promise<void> => {
            await replaceTaskWithTasks({
                originalTask: task,
                strict: true,
                newTasks: DateFallback.removeInferredStatusIfNeeded(task, updatedTasks),
            });
        };

        // Need to create a new instance every time, as cursor/task can change.
        const taskModal = new TaskModal({
            app,
            task,
            onSaveSettings,
            onSubmit,
            allTasks,
        });
        taskModal.open();
    };
}

function createBacklinksClickHandler(app: App): BacklinksEventHandler {
    return async function backlinksClickHandler(ev: MouseEvent, task: Task) {
        const result = await getTaskLineAndFile(task, app.vault);
        if (result) {
            const [line, file] = result;
            const leaf = app.workspace.getLeaf(Keymap.isModEvent(ev));
            // When the corresponding task has been found,
            // suppress the default behavior of the mouse click event
            // (which would interfere e.g. if the query is rendered inside a callout).
            ev.preventDefault();
            // Instead of the default behavior, open the file with the required line highlighted.
            await leaf.openFile(file, { eState: { line } });
        }
    };
}

export async function openQueryTaskSource(app: App, task: Task, file: TFile): Promise<void> {
    try {
        if (app.vault.getFileByPath(file.path) !== file) {
            new Notice(i18n.t('query.toolbar.openSourceFailed'));
            return;
        }
        const line = file.path === task.path ? await getUnambiguousTaskSourceLine(task, app.vault, file) : undefined;
        if (app.vault.getFileByPath(file.path) !== file) {
            new Notice(i18n.t('query.toolbar.openSourceFailed'));
            return;
        }
        const state = line === undefined ? { active: true } : { active: true, eState: { line } };
        await app.workspace.getLeaf('tab').openFile(file, state);
        if (line === undefined) new Notice(i18n.t('query.toolbar.sourceLineUncertain'));
    } catch (error) {
        console.error('Tasks: Could not open query task source.', error);
        new Notice(i18n.t('query.toolbar.openSourceFailed'));
    }
}

function createBacklinksMousedownHandler(app: App): BacklinksEventHandler {
    return async function backlinksMousedownHandler(ev: MouseEvent, task: Task) {
        // Open in a new tab on middle-click.
        // This distinction is not available in the 'click' event, so we handle the 'mousedown' event
        // solely for this.
        // (for regular left-click we prefer the 'click' event, and not to just do everything here, because
        // the 'click' event is more generic for touch devices etc.)
        if (ev.button === 1) {
            ev.preventDefault();
            const result = await getTaskLineAndFile(task, app.vault);
            if (result) {
                const [line, file] = result;
                const leaf = app.workspace.getLeaf('tab');
                await leaf.openFile(file, { eState: { line: line } });
            }
        }
    };
}

import moment from 'moment';
import { Notice } from 'obsidian';
import type { Task } from 'Task/Task';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { State } from '../../src/Obsidian/Cache';
import { QueryResultsRenderer } from '../../src/Renderer/QueryResultsRenderer';
import type { TasksFile } from '../../src/Scripting/TasksFile';
import { mockApp } from '../__mocks__/obsidian';
import { verifyWithFileExtension } from '../TestingTools/ApprovalTestHelpers';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { createTestTasksFile } from '../TestingTools/TasksFileHelpers';
import {
    makeHtmlQueryRendererParameters,
    mockHTMLRenderer,
    tasksMarkdownAndPrettifiedHtml,
    verifyRenderedTasks,
} from './RenderingTestHelpers';

const { noticeMock } = vi.hoisted(() => ({ noticeMock: vi.fn() }));

vi.mock('obsidian', async (importOriginal) => {
    const obsidian = await importOriginal<typeof import('obsidian')>();
    return { ...obsidian, Notice: noticeMock };
});

window.moment = moment;

const englishNumberFormat = class extends Intl.NumberFormat {
    constructor(locales?: ConstructorParameters<typeof Intl.NumberFormat>[0], options?: Intl.NumberFormatOptions) {
        super(locales ?? 'en-US', options);
    }
};
const englishIntl = new Proxy(Intl, {
    get(target, property) {
        return property === 'NumberFormat' ? englishNumberFormat : Reflect.get(target, property, target);
    },
});

function stubEnglishNumberFormat(): void {
    vi.stubGlobal('Intl', englishIntl);
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-12-01'));
    stubEnglishNumberFormat();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetSettings();
    GlobalQuery.getInstance().reset();
});

function makeQueryResultsRenderer(source: string, tasksFile: TasksFile, allTasks: Task[]) {
    const htmlQueryRendererParameters = makeHtmlQueryRendererParameters(allTasks);

    const queryResultsRenderer = new QueryResultsRenderer(
        'block-language-tasks',
        source,
        tasksFile,
        () => Promise.resolve(),
        null,
        mockApp,
        mockHTMLRenderer,
        htmlQueryRendererParameters,
    );

    expect(queryResultsRenderer.query.error).toBeUndefined();
    return queryResultsRenderer;
}

async function verifyRenderedHtml(allTasks: Task[], source: string, state: State = State.Warm): Promise<string> {
    const renderer = makeQueryResultsRenderer(source, createTestTasksFile('file.md'), allTasks);
    const container = document.createElement('div');

    await renderer.render(state, allTasks, container);

    return verifyRenderedTasks(container, allTasks);
}

describe('QueryResultsRenderer - accessing results', () => {
    const aTask = [new TaskBuilder().description('task').build()];
    const twoTasks = [...aTask, new TaskBuilder().description('another task').build()];

    it('should have empty results before rendering', () => {
        const renderer = makeQueryResultsRenderer('', createTestTasksFile('file.md'), aTask);

        expect(renderer.queryResult.totalTasksCount).toEqual(0);
        expect(renderer.filteredQueryResult.totalTasksCount).toEqual(0);
    });

    it('should have actual results after rendering', async () => {
        const renderer = makeQueryResultsRenderer('', createTestTasksFile('file.md'), aTask);

        await renderer.render(State.Warm, aTask, document.createElement('div'));

        expect(renderer.queryResult.totalTasksCount).toEqual(1);
        expect(renderer.filteredQueryResult.totalTasksCount).toEqual(1);
    });

    it('should have actual result after filtering results', async () => {
        const renderer = makeQueryResultsRenderer('', createTestTasksFile('file.md'), twoTasks);

        await renderer.render(State.Warm, twoTasks, document.createElement('div'));

        await renderer.applySearchBoxFilterAndRerender('another', document.createElement('div'));

        expect(renderer.queryResult.totalTasksCount).toEqual(2);
        expect(renderer.filteredQueryResult.totalTasksCount).toEqual(1);
        expect(await renderer.resultsAsMarkdown()).toMatchInlineSnapshot(`
            "- [ ] another task
            "
        `);
    });
});

describe('QueryResultsRenderer - toolbar filtering and copying', () => {
    const mockedNotice = vi.mocked(Notice);
    const tasks = ['First task', 'Second task', 'Third task'].map((description) =>
        new TaskBuilder().description(description).build(),
    );

    beforeEach(() => mockedNotice.mockClear());

    async function renderToolbar(source = 'show toolbar\nhide tree', taskList = tasks) {
        const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        const renderer = makeQueryResultsRenderer(source, createTestTasksFile('file.md'), taskList);
        const content = document.createElement('div');
        await renderer.render(State.Warm, taskList, content);
        const input = content.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input')!;
        const clearButton = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-clear-filter')!;
        const copyButton = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-copy-results')!;
        const enterFilter = (value: string) => {
            input.value = value;
            input.dispatchEvent(new Event('input'));
        };
        return { renderer, content, input, clearButton, copyButton, enterFilter, writeText };
    }

    it('localizes the filter field and copy control and keeps reset hidden while empty', async () => {
        const { input, clearButton, copyButton } = await renderToolbar();

        expect(input.type).toBe('text');
        expect(input.getAttribute('aria-label')).toBe('Filter results');
        expect(input.placeholder).toBe('Filter by description…');
        expect(clearButton.getAttribute('aria-label')).toBe('Clear filter');
        expect(clearButton.hidden).toBe(true);
        expect(copyButton.getAttribute('aria-label')).toBe('Copy results');
    });

    it('applies the filter on Enter, clears on Escape and ignores composing keystrokes', async () => {
        const { renderer, enterFilter, input, copyButton } = await renderToolbar();
        expect(copyButton.textContent).toBe('Copy');
        enterFilter('second');
        const key = (key: string, isComposing = false) =>
            input.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing, cancelable: true }));
        expect(key('Enter', true)).toBe(true);
        expect(renderer.filterString).toBe('');
        expect(key('Enter')).toBe(false);
        await vi.waitFor(() => expect(copyButton.textContent).toBe('Copy · 1'));
        expect(renderer.filterString).toBe('second');
        expect(key('Escape')).toBe(false);
        expect(input.value).toBe('');
        expect(renderer.filterString).toBe('');
        expect(key('Escape')).toBe(true);
    });

    it('uses the live filter on click, including when it has just been cleared', async () => {
        const { renderer, copyButton, enterFilter, writeText } = await renderToolbar();

        enterFilter('second');
        copyButton.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('- [ ] Second task\n'));
        expect(renderer.filterString).toBe('');

        enterFilter('');
        copyButton.click();
        await vi.waitFor(() =>
            expect(writeText).toHaveBeenLastCalledWith('- [ ] First task\n- [ ] Second task\n- [ ] Third task\n'),
        );
    });

    it('shows invalid input on the field and clears that error when corrected', async () => {
        const { content, input, copyButton, enterFilter, writeText } = await renderToolbar();
        enterFilter('First\u2028Second');
        copyButton.click();

        expect(input.value).toBe('First\u2028Second');
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(content.querySelector('[role="alert"]')?.textContent).toBe(
            'Check the description filter before copying.',
        );
        expect(writeText).not.toHaveBeenCalled();

        enterFilter('third');
        expect(content.querySelector('[role="alert"]')).toBeNull();
        expect(input.hasAttribute('aria-invalid')).toBe(false);
        copyButton.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
        expect(writeText).toHaveBeenCalledWith('- [ ] Third task\n');
    });

    it('shows matches among the tasks already shown by a limit', async () => {
        const { renderer, content, input } = await renderToolbar('limit 2\nshow toolbar\nhide tree');

        input.value = 'second';
        await renderer.applySearchBoxFilterAndRerender('second', content);

        expect(renderer.queryResult.totalTasksCount).toBe(2);
        expect(renderer.queryResult.totalTasksCountBeforeLimit).toBe(3);
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(1);
        expect(content.querySelector('.plugin-tasks-toolbar-filter-status')?.textContent).toBe(
            'Matches in the displayed list — 1 of 2 · Before limits — 3',
        );
        expect(await renderer.resultsAsMarkdown()).toContain('Second task');
        expect(await renderer.resultsAsMarkdown()).not.toContain('Third task');
    });

    it('keeps the typed draft through a cache refresh before debounce and copies it immediately', async () => {
        const { renderer, content, enterFilter, writeText } = await renderToolbar();
        enterFilter('second');
        expect(renderer.filterString).toBe('');
        const replacement = document.createElement('div');
        await renderer.render(State.Warm, tasks, replacement);
        const current = replacement.querySelector<HTMLInputElement>('.plugin-tasks-toolbar input')!;
        expect(current.value).toBe('second');
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(1);
        const copy = replacement.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-copy-results')!;
        copy.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('- [ ] Second task\n'));
        // Typing in the old toolbar before it is detached must also reach the replacement.
        enterFilter('third');
        expect(current.value).toBe('third');
        copy.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('- [ ] Third task\n'));
        content.remove();
    });

    it('preserves visible tag memberships until searching before group limits', async () => {
        const list = [
            new TaskBuilder().description('A').tags(['#one']).build(),
            new TaskBuilder().description('B').tags(['#one', '#two']).build(),
            new TaskBuilder().description('C').tags(['#three']).build(),
            new TaskBuilder().description('D').tags(['#three']).build(),
        ];
        const { renderer, content, input, copyButton, writeText } = await renderToolbar(
            'group by tags\nsort by description\nlimit groups 1\nshow toolbar\nhide tree',
            list,
        );
        input.value = 'B';
        await renderer.applySearchBoxFilterAndRerender(input.value, content);
        expect(renderer.filteredQueryResult.groups.map((group) => group.groups)).toEqual([['#two']]);
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(1);
        expect(copyButton.getAttribute('aria-label')).toBe('Copy tasks (1)');
        content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-scope')!.click();
        copyButton.click();
        await vi.waitFor(() => expect(copyButton.getAttribute('aria-label')).toBe('Copy tasks (2)'));
        expect(renderer.filteredQueryResult.groups.map((group) => group.groups)).toEqual([['#one'], ['#two']]);
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(1);
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
        expect(writeText.mock.calls[0][0].match(/- \[ \] B/g)).toHaveLength(2);
    });

    it('never sorts the cache itself, even without filters and with a one-task limit', async () => {
        const original = [tasks[2], tasks[0], tasks[1]];
        const { renderer } = await renderToolbar('sort by description\nlimit 1\nshow toolbar', original);
        expect(renderer.queryResult.groups[0].tasks).toEqual([tasks[0]]);
        expect(original).toEqual([tasks[2], tasks[0], tasks[1]]);
    });

    it('searches and copies beyond a limit without including tasks rejected by the global query', async () => {
        GlobalQuery.getInstance().set('description does not include excluded');
        const extra = new TaskBuilder().description('Third excluded').build();
        const { renderer, content, input, enterFilter, copyButton, clearButton, writeText } = await renderToolbar(
            'limit 2\nshow toolbar\nhide tree',
            [...tasks, extra],
        );
        const scope = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-scope')!;
        expect(scope.hidden).toBe(true);
        enterFilter('Third');
        await renderer.applySearchBoxFilterAndRerender(input.value, content);
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(0);
        expect(scope.hidden).toBe(false);
        scope.click();
        copyButton.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('- [ ] Third task\n'));
        expect(content.querySelector('.plugin-tasks-toolbar-filter-status')?.textContent).toBe(
            'Matches before limits — 1 of 3',
        );
        expect(content.querySelector('.task-count')?.textContent).toBe('Before limits — 3');
        expect(copyButton.getAttribute('aria-label')).toBe('Copy tasks (1)');
        enterFilter('second');
        copyButton.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('- [ ] Second task\n'));
        clearButton.click();
        await vi.waitFor(() => expect(renderer.filteredQueryResult.totalTasksCount).toBe(2));
        expect(scope.hidden).toBe(true);
        expect(scope.textContent).toBe('Search all query matches');
    });

    it('retains the group limit until explicitly expanded and respects hidden task counts', async () => {
        const { renderer, input, content, copyButton, writeText } = await renderToolbar(
            'group by status\nlimit groups 1\nshow toolbar\nhide tree\nhide task count',
        );
        input.value = 'Third';
        await renderer.applySearchBoxFilterAndRerender(input.value, content);
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(0);
        const scope = content.querySelector<HTMLButtonElement>('.plugin-tasks-toolbar-scope')!;
        scope.click();
        await vi.waitFor(() => expect(content.querySelector('li')).not.toBeNull());
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(1);
        expect(content.querySelector('.task-count')).toBeNull();
        expect(content.querySelector('.plugin-tasks-toolbar-filter-status')?.textContent).toBe('');
        expect(copyButton.getAttribute('aria-label')).toBe('Copy results');
        copyButton.click();
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Third task')));
        scope.click();
        expect(renderer.filteredQueryResult.totalTasksCount).toBe(0);
    });

    it('shows a separate empty state and resets immediately to the unfiltered query result', async () => {
        const { renderer, content, clearButton, input } = await renderToolbar();

        input.value = 'no matching task';
        await renderer.applySearchBoxFilterAndRerender('no matching task', content);

        expect(content.querySelector('.plugin-tasks-toolbar-filter-status')?.textContent).toBe(
            'Matches in the displayed list — 0 of 3',
        );
        expect(content.querySelector('.plugin-tasks-filter-empty')?.textContent).toBe(
            'No matches among the shown tasks.',
        );
        expect(clearButton.hidden).toBe(false);

        clearButton.click();
        await vi.waitFor(() => expect(renderer.filterString).toBe(''));

        expect(renderer.filteredQueryResult.totalTasksCount).toBe(3);
        expect(content.querySelector('.plugin-tasks-filter-empty')).toBeNull();
        expect(clearButton.hidden).toBe(true);
    });

    it('copies empty Markdown and reports zero tasks when the filter has no matches', async () => {
        const { copyButton, enterFilter, writeText } = await renderToolbar();
        enterFilter('no matching task');
        copyButton.click();

        await vi.waitFor(() => expect(mockedNotice).toHaveBeenCalledWith('Copied 0 tasks'));
        expect(writeText).toHaveBeenCalledWith('');
    });

    it('reports the number of tasks actually copied, including unmatched children in the tree', async () => {
        const parent = new TaskBuilder().description('Parent match').build();
        const child = new TaskBuilder().description('Nested child').indentation('  ').parent(parent).build();
        // TaskBuilder links its intermediate and final Task instances to the parent.
        parent.children.splice(0, parent.children.length - 1);
        const { copyButton, enterFilter, writeText } = await renderToolbar('show toolbar\nshow tree', [parent, child]);

        enterFilter('Parent match');
        copyButton.click();

        await vi.waitFor(() => expect(mockedNotice).toHaveBeenCalledWith('Copied 2 tasks'));
        expect(writeText).toHaveBeenCalledWith('- [ ] Parent match\n    - [ ] Nested child\n');
    });

    it('reports a refused clipboard write and allows another attempt', async () => {
        const { copyButton, enterFilter, writeText } = await renderToolbar();
        writeText.mockRejectedValueOnce(new DOMException('Clipboard access denied', 'NotAllowedError'));
        enterFilter('second');
        copyButton.click();

        await vi.waitFor(() => expect(mockedNotice).toHaveBeenCalledWith('Could not copy results to the clipboard.'));
        expect(mockedNotice).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledWith('- [ ] Second task\n');

        copyButton.click();
        await vi.waitFor(() => expect(mockedNotice).toHaveBeenLastCalledWith('Copied 1 task'));
        expect(writeText).toHaveBeenCalledTimes(2);
    });
});

describe('QueryResultsRenderer - rendering queries', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2023-07-05'));
    });

    it('should render the toolbar', async () => {
        const source = 'show toolbar';
        const noTasks: Task[] = [];
        await verifyRenderedHtml(noTasks, source);
    });

    it('should not render the toolbar', async () => {
        const source = 'hide toolbar';
        const noTasks: Task[] = [];
        await verifyRenderedHtml(noTasks, source);
    });

    it('fully populated task', async () => {
        // The approved file from this test is embedded in the user documentation,
        // so we ignore any GlobalQuery, to avoid accidental changes to the docs:
        GlobalQuery.getInstance().reset();

        const allTasks = [TaskBuilder.createFullyPopulatedTask()];
        await verifyRenderedHtml(allTasks, 'show urgency');
    });

    it('fully populated task - short mode', async () => {
        // The approved file from this test is embedded in the user documentation,
        // so we ignore any GlobalQuery, to avoid accidental changes to the docs:
        GlobalQuery.getInstance().reset();

        const allTasks = [TaskBuilder.createFullyPopulatedTask()];
        await verifyRenderedHtml(allTasks, 'show urgency\nshort mode');
    });

    it('should render search-time error', async () => {
        const source = 'sort by function task.linenumer';
        const twoTasks: Task[] = [
            new TaskBuilder().description('first').build(),
            new TaskBuilder().description('second').build(),
        ];

        await verifyRenderedHtml(twoTasks, source);
    });

    it('should render columns view', async () => {
        const source = 'view columns by function task.description';
        const twoTasks: Task[] = [
            new TaskBuilder().description('first').build(),
            new TaskBuilder().description('second').build(),
        ];

        const html = await verifyRenderedHtml(twoTasks, source);
        expect(html).toContain('<div class="tasks-columns">');
    });

    describe('group counts', () => {
        const showGroupCountHideOtherStuff = [
            'show group count',
            'group by priority',
            'group by function task.description',
            'hide edit button',
            'hide backlink',
        ].join('\n');

        const threeTasks: Task[] = [
            new TaskBuilder().description('1').build(),
            new TaskBuilder().description('2+3').build(),
            new TaskBuilder().description('2+3').build(),
        ];

        const makeHeadingAndCountHtml = (expectedHeading: string, expectedCountLabel: string): string =>
            [
                '  <h5 class="tasks-group-heading">',
                `    For test purposes: ${expectedHeading}`,
                `    <span class="tasks-group-count">(${expectedCountLabel})</span>`,
                '  </h5>',
            ].join('\n');

        const expectedPriorityHeading = '"tasks-group-heading">For test purposes: %%3%%Normal priority';

        it('should render group counts', async () => {
            const html = await verifyRenderedHtml(threeTasks, showGroupCountHideOtherStuff);
            expect(html).toContain(expectedPriorityHeading);
            expect(html).toContain(makeHeadingAndCountHtml('1', '1 task'));
            expect(html).toContain(makeHeadingAndCountHtml('2+3', '2 tasks'));
        });

        it('should render limited group counts', async () => {
            const query = 'limit groups 1\n' + showGroupCountHideOtherStuff;
            const html = await verifyRenderedHtml(threeTasks, query);
            expect(html).toContain(expectedPriorityHeading);
            expect(html).toContain(makeHeadingAndCountHtml('1', '1 task'));
            expect(html).toContain(makeHeadingAndCountHtml('2+3', '1 of 2 tasks'));
        });
    });
});

describe('QueryResultsRenderer - responding to file edits', () => {
    it('should update the query when its file path is changed', () => {
        // Arrange
        const source = 'path includes {{query.file.path}}';
        const renderer = makeQueryResultsRenderer(source, createTestTasksFile('oldPath.md'), []);
        expect(renderer.query.explainQuery()).toContain('path includes oldPath.md');

        // Act
        renderer.setTasksFile(createTestTasksFile('newPath.md'));

        // Assert
        expect(renderer.query.explainQuery()).toContain('path includes newPath.md');
    });

    it('should be able to reread the query when query settings are changed', () => {
        // Arrange
        updateSettings({ presets: { CurrentGrouping: 'group by PATH' } });
        const source = 'preset CurrentGrouping';
        const renderer = makeQueryResultsRenderer(source, createTestTasksFile('any file.md'), []);
        expect(renderer.query.explainQuery()).toContain('group by PATH');

        // Act
        updateSettings({ presets: { CurrentGrouping: 'group by DUE' } });
        renderer.rereadQueryFromFile();

        // Assert
        expect(renderer.query.explainQuery()).toContain('group by DUE');
    });
});

/**
 * See https://github.com/approvals/ApprovalTests.Python/blob/main/docs/reference/storyboard.md
 */
class RendererStoryboard {
    private output: string = `<html>
<meta charset="UTF-8">
`;
    private readonly allTasks: Task[];
    readonly renderer: QueryResultsRenderer;

    constructor(source: string, allTasks: Task[]) {
        this.allTasks = allTasks;
        this.renderer = makeQueryResultsRenderer(source, createTestTasksFile('file.md'), allTasks);
    }

    /**
     * This simulates QueryRenderer.renderResults()
     * Returns the prettified rendered HTML, to allow 'expect' calls to be added.
     * @param description
     */
    public async renderAndAddFrame(description: string) {
        const container = document.createElement('div');
        await this.renderer.render(State.Warm, this.allTasks, container);

        return this.addFrame(description, container);
    }

    public async addFrame(description: string, container: HTMLDivElement) {
        this.output += `<h2>${description}:</h2>\n\n`;
        this.output += `<p>Results filter: '${this.renderer.filterString}'</p>\n`;

        const { tasksAsMarkdown, prettyHTML } = await tasksMarkdownAndPrettifiedHtml(container, this.allTasks);
        this.output += tasksAsMarkdown + prettyHTML;

        return { prettyHTML, container };
    }

    public verify() {
        this.output += '</html>\n';
        verifyWithFileExtension(this.output, 'html');
    }
}

describe('QueryResultsRenderer - sequences', () => {
    const parent = new TaskBuilder().description('parent').dueDate('2025-12-01').build();
    const child = new TaskBuilder().description('child').indentation('  ').id('childID').parent(parent).build();
    const parentAndChild = [parent, child];

    it('global query change to task layout option', async () => {
        // see issue #3702
        const source = 'explain';
        const storyboard = new RendererStoryboard(source, parentAndChild);
        const dueDate = '📅 2025-12-01';

        {
            const { prettyHTML } = await storyboard.renderAndAddFrame('Initial results');
            expect(prettyHTML).toContain(dueDate);
        }

        GlobalQuery.getInstance().set('hide due date');
        storyboard.renderer.rereadQueryFromFile();

        {
            const { prettyHTML } = await storyboard.renderAndAddFrame('Check that due date is hidden by global query');
            expect(prettyHTML).not.toContain(dueDate);
        }

        storyboard.verify();
    });

    it('global query change to query layout option', async () => {
        const source = 'explain';
        const storyboard = new RendererStoryboard(source, parentAndChild);
        const urgency = '<span class="tasks-urgency">10.75</span>';

        {
            const { prettyHTML } = await storyboard.renderAndAddFrame('Initial results');
            expect(prettyHTML).not.toContain(urgency);
        }

        GlobalQuery.getInstance().set('show urgency');
        storyboard.renderer.rereadQueryFromFile();

        {
            const { prettyHTML } = await storyboard.renderAndAddFrame('Check that urgency is shown by global query');
            expect(prettyHTML).toContain(urgency);
        }

        storyboard.verify();
    });

    it('rerendered results retain the filter', async () => {
        const storyboard = new RendererStoryboard('', parentAndChild);

        const { container } = await storyboard.renderAndAddFrame('Initial results - expect 2 tasks');

        await storyboard.renderer.applySearchBoxFilterAndRerender('parent', container);
        await storyboard.addFrame('Filtered results (parent) - expect 1 task', container);

        GlobalQuery.getInstance().set('sort by function reverse task.description.length');
        storyboard.renderer.rereadQueryFromFile();

        await storyboard.renderAndAddFrame('Filtered results after editing Global Query - expect same 1 task');

        storyboard.verify();
    });
});

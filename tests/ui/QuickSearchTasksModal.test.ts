import moment from 'moment';
import { Component, Notice, Scope } from 'obsidian';

import { standardStatusLabel } from '../../src/Renderer/standardStatusLabel';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { Priority } from '../../src/Task/Priority';
import {
    QuickSearchTasksModal,
    openTaskAtSourceLocation,
    taskSearchMetadataText,
    taskSearchSuggestionText,
} from '../../src/ui/QuickSearchTasksModal';
import { GlobalFilter } from '../../src/Config/GlobalFilter';
import { Status } from '../../src/Statuses/Status';
import { fromMarkdown } from '../TestingTools/TestHelpers';
import { getTaskLineAndFile } from '../../src/Obsidian/File';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { i18n } from '../../src/i18n/i18n';

vi.mock('obsidian', async () => ({
    ...(await vi.importActual('../__mocks__/obsidian')),
    Notice: vi.fn(),
}));
vi.mock('../../src/Obsidian/File', () => ({ getTaskLineAndFile: vi.fn() }));

window.moment = moment;

const MockedNotice = vi.mocked(Notice);

// This test data is duplicated from QuickSearchTasks.test.ts,
// because we prefer reliability of tests over DRY in test code.
const writeReleaseNotes = new TaskBuilder()
    .description('Write release notes')
    .path('Projects/Release.md')
    .lineNumber(12)
    .precedingHeader('Preparation')
    .build();

const reviewRELEASEChecklist = new TaskBuilder()
    .description('Review RELEASE checklist')
    .path('Projects/Review.md')
    .lineNumber(31)
    .precedingHeader('Quality')
    .build();

const releaseCompleted = new TaskBuilder()
    .description('Release completed')
    .status(Status.DONE)
    .path('Archive.md')
    .build();

const reviewADocument = new TaskBuilder()
    .description('Review a document')
    .tags(['#release'])
    .path('Projects/Review.md')
    .build();

// These are added in alphabetical order by description
const tasks = [releaseCompleted, reviewRELEASEChecklist, reviewADocument, writeReleaseNotes];

describe('Describing matching task', () => {
    it('should provide the description, source file name, and preceding heading for each suggestion', () => {
        expect(taskSearchSuggestionText(writeReleaseNotes)).toEqual({
            description: 'Write release notes',
            source: 'Release.md',
            heading: 'Preparation',
        });
    });

    it('should use a clear fallback when a task has no preceding heading', () => {
        const task = new TaskBuilder().description('Inbox task').path('Inbox.md').precedingHeader(null).build();

        expect(taskSearchSuggestionText(task)).toEqual({
            description: 'Inbox task',
            source: 'Inbox.md',
            heading: 'No heading',
        });
    });

    it('should list due dates before scheduled and start dates in task metadata', () => {
        const task = new TaskBuilder()
            .priority(Priority.High)
            .startDate('2023-07-02')
            .scheduledDate('2023-07-03')
            .dueDate('2023-07-04')
            .build();

        expect(taskSearchMetadataText(task)).toEqual([
            expect.stringContaining('2023-07-04'),
            expect.stringContaining('2023-07-03'),
            expect.stringContaining('2023-07-02'),
            expect.any(String),
        ]);
    });
});

describe('Rendering matching tasks', () => {
    afterEach(() => {
        GlobalFilter.getInstance().reset();
    });

    function getStatus(element: HTMLDivElement): HTMLElement | null {
        return element.querySelector('.tasks-quick-search-result-status');
    }

    function getDescriptionTextContent(element: HTMLDivElement): string | null | undefined {
        return element.querySelector('.tasks-quick-search-result-description')?.textContent;
    }

    function getLocationTextContent(element: HTMLDivElement): string | null | undefined {
        return element.querySelector('.tasks-quick-search-result-location')?.textContent;
    }

    function getMetadata(element: HTMLDivElement): HTMLElement | null {
        return element.querySelector('.tasks-quick-search-result-metadata');
    }

    it('should render the status, description, location, and metadata elements', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const element = document.createElement('div');

        modal.renderSuggestion(writeReleaseNotes, element);

        expect(getStatus(element)?.textContent).toBe(writeReleaseNotes.status.name);
        expect(getDescriptionTextContent(element)).toEqual('Write release notes');
        expect(getLocationTextContent(element)).toEqual('Release.md · Preparation');
        expect(getMetadata(element)).not.toBeNull();
        expect(element.querySelector('.tasks-quick-search-result-snippet')).toBeNull();
        const actionButtons = element.querySelectorAll<HTMLButtonElement>('.tasks-quick-search-result-actions button');
        expect(actionButtons).toHaveLength(2);
        expect(actionButtons[0].classList).toContain('tasks-quick-search-result-edit');
        expect(actionButtons[0].getAttribute('aria-label')).toBe(i18n.t('quickSearch.editTask'));
        expect(actionButtons[0].getAttribute('test-icon')).toBe('pencil');
        expect(actionButtons[1].classList).toContain('tasks-quick-search-result-update');
        expect(actionButtons[1].getAttribute('aria-label')).toBe(i18n.t('quickSearch.appendUpdate'));
        expect(actionButtons[1].getAttribute('test-icon')).toBe('message-square-plus');
    });

    it('keeps unique labels short and disambiguates all case-insensitive namesakes when the index changes', () => {
        const source = (path: string) => new TaskBuilder().path(path).description('check this').build();
        let data = [
            'A/Лист.md',
            'A/Лист.md',
            'B/лист.md',
            'C/ЛИСТ.md',
            'C/Лист2.md',
            'A/Лист.md',
            'A/Name.md',
            'A/Name.md',
        ].map(source);
        const picker = new QuickSearchTasksModal({} as any, () => data, vi.fn());
        picker.getSuggestions('check');
        expect([...picker['taskSourceLabels'].entries()]).toEqual([
            ['A/Лист.md', 'A/Лист.md'],
            ['B/лист.md', 'B/лист.md'],
            ['C/ЛИСТ.md', 'C/ЛИСТ.md'],
            ['C/Лист2.md', 'Лист2.md'],
            ['A/Name.md', 'Name.md'],
        ]);
        data = [source('A/Лист.md')];
        picker.getSuggestions('check');
        expect([...picker['taskSourceLabels'].entries()]).toEqual([['A/Лист.md', 'Лист.md']]);
        data = [];
        expect(picker.getSuggestions('check')).toEqual([]);
    });

    it('should include the folder path when notes have the same name', () => {
        const projectReview = new TaskBuilder().description('Review project').path('Projects/Review.md').build();
        const archiveReview = new TaskBuilder().description('Review archive').path('Archive/Review.md').build();
        const modal = new QuickSearchTasksModal({} as any, () => [projectReview, archiveReview], vi.fn());
        const suggestions = modal.getSuggestions('Review');
        const projectElement = document.createElement('div');
        const archiveElement = document.createElement('div');

        modal.renderSuggestion(
            suggestions.find((task) => task.path === projectReview.path)!,
            projectElement,
        );
        modal.renderSuggestion(
            suggestions.find((task) => task.path === archiveReview.path)!,
            archiveElement,
        );

        expect(getLocationTextContent(projectElement)).toContain('Projects/Review.md');
        expect(getLocationTextContent(archiveElement)).toContain('Archive/Review.md');
    });

    it('should show guidance before searching and a no-results message after a non-matching query', () => {
        const modal = new QuickSearchTasksModal({} as any, () => [], vi.fn());

        expect(modal.getSuggestions('')).toEqual([]);
        expect(modal.emptyStateText).toBe(i18n.t('quickSearch.initialGuidance'));

        expect(modal.getSuggestions('missing')).toEqual([]);
        expect(modal.emptyStateText).toBe(i18n.t('quickSearch.noResults'));
    });

    it('should keep the options button separate from the search input clear control', () => {
        const modal = new QuickSearchTasksModal({} as any, () => [], vi.fn());
        const inputContainer = document.createElement('div');
        const input = document.createElement('input');
        input.className = 'prompt-input';
        inputContainer.appendChild(input);
        const clearButton = inputContainer.createDiv({ cls: 'search-input-clear-button' });
        modal.inputEl = input;
        Object.defineProperty(modal.modalEl, 'addClass', {
            value: (className: string) => modal.modalEl.classList.add(className),
        });

        modal.onOpen();

        expect(modal.modalEl.querySelector('.tasks-quick-search-hint')?.textContent).toBe(
            i18n.t('quickSearch.openHint'),
        );
        const optionsButton = modal.modalEl.querySelector<HTMLButtonElement>('.tasks-quick-search-options-button');
        expect(optionsButton).not.toBeNull();
        expect(optionsButton).not.toBe(clearButton);
        expect(optionsButton?.type).toBe('button');
        expect(optionsButton?.getAttribute('aria-label')).toBe(i18n.t('quickSearch.optionsLabel'));
        expect(optionsButton?.getAttribute('test-icon')).toBe('settings');
        expect(optionsButton?.getAttribute('test-tooltip')).toBe(i18n.t('quickSearch.optionsLabel'));
        expect(clearButton.parentElement).not.toBe(optionsButton?.parentElement);
        expect(optionsButton?.textContent).toBe('Options');
        expect(inputContainer.querySelector('button')).toBeNull();
    });

    it('handles focused actions in the Obsidian keymap before the modal consumes Escape and Enter', () => {
        const register = vi.spyOn(Scope.prototype, 'register');
        const unregister = vi.spyOn(Scope.prototype, 'unregister');
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const dispatch = (name: string) => {
            const handler = register.mock.calls.find((args) => args[1] === name)?.[2];
            expect(handler).toBeDefined();
            return handler!(new KeyboardEvent('keydown', { key: name }), {} as any);
        };
        modal.inputEl = document.createElement('input');
        modal.modalEl.appendChild(modal.inputEl);
        const actions = modal.modalEl.createDiv({ cls: 'tasks-quick-search-result-actions' });
        const button = document.createElement('button');
        actions.appendChild(button);
        const click = vi.spyOn(button, 'click');
        const close = vi.spyOn(modal, 'close').mockImplementation(() => {});
        document.body.appendChild(modal.modalEl);
        try {
            modal.inputEl.focus();
            expect(register.mock.calls.some((args) => args[1] === 'Enter')).toBe(false);
            button.focus();
            expect(dispatch('Enter')).toBe(false);
            expect(click).toHaveBeenCalledOnce();
            expect(dispatch('Escape')).toBe(false);
            expect(document.activeElement).toBe(modal.inputEl);
            expect(close).not.toHaveBeenCalled();
            const enter = register.mock.calls.findIndex((args) => args[1] === 'Enter');
            expect(unregister).toHaveBeenCalledWith(register.mock.results[enter].value);
            expect(dispatch('Escape')).toBe(false);
            expect(close).toHaveBeenCalledOnce();
        } finally {
            modal.modalEl.remove();
            unregister.mockRestore();
            register.mockRestore();
        }
    });

    it('uses the selected row for Tab, arrows move between actions, and Escape returns to search', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        modal.inputEl = document.createElement('input');
        Object.defineProperty(modal.modalEl, 'addClass', {
            value: (name: string) => modal.modalEl.classList.add(name),
        });
        document.body.appendChild(modal.modalEl);
        modal.modalEl.appendChild(modal.inputEl);
        try {
            modal.onOpen();
            const hits = modal.getSuggestions('release');
            expect(modal.modalEl.querySelector('.tasks-quick-search-count')?.textContent).toBe(
                'Found · ' + hits.length,
            );
            modal.renderSuggestion(writeReleaseNotes, modal.modalEl.createDiv());
            const selected = modal.modalEl.createDiv({ cls: 'is-selected' });
            modal.renderSuggestion(reviewRELEASEChecklist, selected);
            const buttons = selected.querySelectorAll('button');
            expect(buttons[0].textContent).toBe('Edit');
            expect(buttons[1].textContent).toBe('Add update');
            const press = (key: string) =>
                document.activeElement?.dispatchEvent(
                    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
                );
            modal.inputEl.focus();
            press('Tab');
            expect(document.activeElement).toBe(buttons[0]);
            press('ArrowRight');
            expect(document.activeElement).toBe(buttons[1]);
            press('Escape');
            expect(document.activeElement).toBe(modal.inputEl);
        } finally {
            modal.onClose();
            modal.modalEl.remove();
        }
    });

    it('unloads rendered row components before rendering the next input results', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const unload = vi.spyOn(Component.prototype, 'unload');
        try {
            const firstSuggestions = modal.getSuggestions('release');
            expect(firstSuggestions.length).toBeGreaterThan(0);
            firstSuggestions.forEach((task) => modal.renderSuggestion(task, document.createElement('div')));

            const secondSuggestions = modal.getSuggestions('completed');

            expect(unload).toHaveBeenCalledTimes(firstSuggestions.length);
            secondSuggestions.forEach((task) => modal.renderSuggestion(task, document.createElement('div')));
            modal.onClose();

            expect(unload).toHaveBeenCalledTimes(firstSuggestions.length + secondSuggestions.length);
        } finally {
            unload.mockRestore();
        }
    });

    it('marks whole-index results outside Global Query scope without showing raw Markdown', () => {
        const inWorkingScope = new TaskBuilder().description('Review release plan').path('Projects/Release.md').build();
        const outsideWorkingScope = new TaskBuilder()
            .description('Review release archive')
            .path('Archive/Release.md')
            .build();
        const tasks = [inWorkingScope, outsideWorkingScope];

        GlobalQuery.getInstance().set('path includes Projects');
        updateSettings({ quickSearch: { fuzzyMatching: false, wholeIndex: true } });
        try {
            const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
            expect(modal.getSuggestions('release')).toContain(outsideWorkingScope);
            const element = document.createElement('div');
            modal.renderSuggestion(outsideWorkingScope, element);

            expect(element.querySelector('.tasks-quick-search-result-scope-badge')?.textContent).toBe(
                'Outside working set',
            );
            expect(element.querySelector('.tasks-quick-search-result-snippet')).toBeNull();
        } finally {
            GlobalQuery.getInstance().reset();
            resetSettings();
        }
    });

    it.each([
        [false, '#task Do Stuff'],
        [true, 'Do Stuff'],
    ])(
        'should honour "Remove global filter from description" setting: %s',
        (removeGlobalFilter: boolean, expectedDescription: string) => {
            GlobalFilter.getInstance().set('#task');
            GlobalFilter.getInstance().setRemoveGlobalFilter(removeGlobalFilter);

            const taskListWithGlobalFilter = fromMarkdown('- [ ] #task Do Stuff');

            const modal = new QuickSearchTasksModal({} as any, () => taskListWithGlobalFilter, vi.fn());
            const element = document.createElement('div');

            modal.renderSuggestion(taskListWithGlobalFilter[0], element);

            expect(getDescriptionTextContent(element)).toEqual(expectedDescription);
        },
    );

    it('translates only unchanged stock status labels and retains the heading', async () => {
        const original = i18n.language;
        try {
            await i18n.changeLanguage('ru');
            const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
            const row = document.createElement('div');
            modal.renderSuggestion(writeReleaseNotes, row);
            expect(getStatus(row)?.textContent).toBe('К выполнению');
            expect(getLocationTextContent(row)).toBe('Release.md · Preparation');
            expect(standardStatusLabel(Status.DONE)).toBe('Выполнена');
            expect(standardStatusLabel(Status.CANCELLED)).toBe('Отменена');
            expect(standardStatusLabel(Status.IN_PROGRESS)).toBe('В работе');
            expect(standardStatusLabel({ name: 'Todo', symbol: '!', type: Status.TODO.type })).toBe('Todo');
            expect(standardStatusLabel({ name: 'Todo', symbol: ' ', type: Status.DONE.type })).toBe('Todo');
            expect(standardStatusLabel({ name: 'Queue', symbol: ' ', type: Status.TODO.type })).toBe('Queue');
            expect(writeReleaseNotes.status.name).toBe('Todo');
        } finally {
            await i18n.changeLanguage(original);
        }
    });

    it('shows status as text without implying an action to complete the task', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const incompleteElement = document.createElement('div');
        const completeElement = document.createElement('div');
        const inProgressTask = new TaskBuilder().description('In progress task').status(Status.IN_PROGRESS).build();

        modal.renderSuggestion(inProgressTask, incompleteElement);
        modal.renderSuggestion(releaseCompleted, completeElement);

        expect(incompleteElement.querySelector('input, [role=checkbox]')).toBeNull();
        expect(completeElement.querySelector('input, [role=checkbox]')).toBeNull();
        expect(getStatus(incompleteElement)?.textContent).toBe('In Progress');
        expect(getStatus(completeElement)?.textContent).toBe(releaseCompleted.status.name);
        expect(getStatus(completeElement)?.classList.contains('is-done')).toBe(true);
    });

    it('labels a scheduled date inferred from the file without adding it to the task text', () => {
        const task = new TaskBuilder().scheduledDate('2026-12-12').scheduledDateIsInferred(true).build();
        const original = task.toFileLineString();
        const metadata = taskSearchMetadataText(task).join(' ');
        expect(metadata).toContain('2026-12-12');
        expect(metadata).toContain(i18n.t('quickSearch.inferredDate'));
        expect(task.toFileLineString()).toBe(original);
    });

    it('keeps search open on a dismissed board chooser, reports real failures and never retries via legacy open', async () => {
        const task = new TaskBuilder().path('Home/Notes.md').lineNumber(4).description('My task').build();
        const api = {
            canOpen: () => true,
            open: vi.fn(async () => true),
            openWithResult: vi.fn(async (): Promise<boolean | null> => null),
        };
        const app = { plugins: { plugins: { 'obsidian-kanban': { cardNavigation: api } } } };
        const modal = new QuickSearchTasksModal(app as any, () => [task], vi.fn());
        modal.close = vi.fn();
        const row = document.body.createDiv();
        try {
            MockedNotice.mockClear();
            modal.renderSuggestion(task, row);
            const button = row.querySelector<HTMLButtonElement>('.tasks-quick-search-result-board')!;
            button.click();
            button.click();
            await vi.waitFor(() => expect(button.disabled).toBe(false));
            expect(api.openWithResult).toHaveBeenCalledExactlyOnceWith(task.path, task.originalMarkdown);
            expect(modal.close).not.toHaveBeenCalled();
            expect(MockedNotice).not.toHaveBeenCalled();
            api.openWithResult.mockResolvedValue(false);
            button.click();
            await vi.waitFor(() => expect(button.disabled).toBe(false));
            expect(MockedNotice).toHaveBeenCalledExactlyOnceWith(i18n.t('quickSearch.sourceUncertain'));
            expect(modal.close).not.toHaveBeenCalled();
            api.openWithResult.mockResolvedValue(true);
            button.click();
            await vi.waitFor(() => expect(modal.close).toHaveBeenCalledOnce());
            expect(api.open).not.toHaveBeenCalled();
        } finally {
            row.remove();
        }
    });

    it('links only after explicit activation, keeps the picker on cancel, and offers Open for linked tasks', async () => {
        const task = new TaskBuilder().path('Home/Notes.md').lineNumber(4).description('My task').build();
        const api = {
            canLink: vi.fn(() => true),
            link: vi.fn(async () => false),
            canOpen: vi.fn(() => false),
            open: vi.fn(async () => true),
        };
        const app = { plugins: { plugins: { 'obsidian-kanban': { cardNavigation: api } } } };
        const modal = new QuickSearchTasksModal(app as any, () => [task], vi.fn());
        modal.close = vi.fn();
        const row = document.body.createDiv();
        try {
            const select = vi.fn();
            row.addEventListener('click', select);
            modal.renderSuggestion(task, row);
            const button = row.querySelector<HTMLButtonElement>('.tasks-quick-search-result-link-board')!;
            expect(button.getAttribute('aria-label')).toBe(i18n.t('quickSearch.linkToBoard'));
            expect(api.link).not.toHaveBeenCalled();
            button.focus();
            button.click();
            button.click();
            expect(api.link).toHaveBeenCalledExactlyOnceWith(task.path, task.originalMarkdown, 4);
            await vi.waitFor(() => expect(button.disabled).toBe(false));
            expect(document.activeElement).toBe(button);
            expect(select).not.toHaveBeenCalled();
            expect(modal.close).not.toHaveBeenCalled();
            api.link.mockResolvedValue(true);
            button.click();
            await vi.waitFor(() => expect(modal.close).toHaveBeenCalledOnce());
            api.canOpen.mockReturnValue(true);
            const linked = row.createDiv();
            modal.renderSuggestion(task, linked);
            expect(linked.querySelector('.tasks-quick-search-result-link-board')).toBeNull();
            expect(linked.querySelector('.tasks-quick-search-result-board')).not.toBeNull();
            expect(api.link).toHaveBeenCalledTimes(2);
        } finally {
            row.remove();
        }
    });

    it('only offers board navigation for a recognized card and retains the picker on ambiguous results', async () => {
        const task = fromMarkdown('- [ ] Review release')[0];
        const api = { canOpen: vi.fn().mockReturnValue(true), open: vi.fn().mockResolvedValue(false) };
        const app = { plugins: { plugins: { 'obsidian-kanban': { cardNavigation: api } } } };
        const modal = new QuickSearchTasksModal(app as any, () => [task], vi.fn());
        const close = vi.fn();
        modal.close = close;
        const el = document.createElement('div');
        const select = vi.fn();
        el.addEventListener('click', select);
        modal.renderSuggestion(task, el);
        const button = el.querySelector<HTMLButtonElement>('.tasks-quick-search-result-board')!;
        expect(button.getAttribute('aria-label')).toBe(i18n.t('quickSearch.showOnBoard'));
        button.click();
        await vi.waitFor(() => expect(button.disabled).toBe(false));
        expect(api.open).toHaveBeenCalledWith(task.path, task.originalMarkdown);
        expect(select).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        expect(MockedNotice).toHaveBeenCalledWith(i18n.t('quickSearch.sourceUncertain'));
        api.open.mockResolvedValue(true);
        button.click();
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
        api.canOpen.mockReturnValue(false);
        const ordinary = document.createElement('div');
        modal.renderSuggestion(task, ordinary);
        expect(ordinary.querySelector('.tasks-quick-search-result-board')).toBeNull();
    });
});

describe('Opening a selected task', () => {
    it('should inform the user when the selected task can no longer be found', async () => {
        const app = { vault: {}, workspace: { getLeaf: vi.fn() } } as any;
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.mocked(getTaskLineAndFile).mockResolvedValue(undefined);

        await openTaskAtSourceLocation(writeReleaseNotes, app);

        expect(app.workspace.getLeaf).not.toHaveBeenCalled();
        expect(warning).toHaveBeenCalledWith(
            'Tasks: Could not open the selected task.\nIt may have changed. Try searching again.',
        );
        expect(MockedNotice).toHaveBeenCalledWith(
            'Tasks: Could not open the selected task.\nIt may have changed. Try searching again.',
        );
        warning.mockRestore();
    });

    it('should open the selected task at its current source line', async () => {
        const openFile = vi.fn();
        const app = {
            vault: {},
            workspace: { getLeaf: vi.fn(() => ({ openFile })) },
        } as any;
        const task = writeReleaseNotes;
        const file = { path: 'Projects/Release.md' } as any;
        vi.mocked(getTaskLineAndFile).mockResolvedValue([12, file]);

        await openTaskAtSourceLocation(task, app);

        expect(app.workspace.getLeaf).toHaveBeenCalledWith(false);
        expect(openFile).toHaveBeenCalledWith(file, { eState: { line: 12 } });
    });

    it('should handle a failure to open the selected task source', async () => {
        const openFile = vi.fn().mockRejectedValue(new Error('Unable to open file'));
        const app = {
            vault: {},
            workspace: { getLeaf: vi.fn(() => ({ openFile })) },
        } as any;
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(getTaskLineAndFile).mockResolvedValue([12, { path: 'Projects/Release.md' } as any]);

        await expect(openTaskAtSourceLocation(writeReleaseNotes, app)).resolves.toBeUndefined();

        expect(error).toHaveBeenCalledWith('Tasks: Could not open task source.', expect.any(Error));
        error.mockRestore();
    });
});

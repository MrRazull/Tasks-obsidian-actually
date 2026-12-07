import moment from 'moment';
import { Component, Notice } from 'obsidian';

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
    function getCheckbox(element: HTMLDivElement): HTMLElement | null {
        return element.querySelector('.tasks-quick-search-result-checkbox');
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

    it('should render the checkbox, description, location, and metadata elements', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const element = document.createElement('div');

        modal.renderSuggestion(writeReleaseNotes, element);

        expect(getCheckbox(element)).not.toBeNull();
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

        const optionsButton = inputContainer.querySelector<HTMLButtonElement>('.tasks-quick-search-options-button');
        expect(optionsButton).not.toBeNull();
        expect(optionsButton).not.toBe(clearButton);
        expect(optionsButton?.type).toBe('button');
        expect(optionsButton?.getAttribute('aria-label')).toBe(i18n.t('quickSearch.optionsLabel'));
        expect(optionsButton?.getAttribute('test-icon')).toBe('settings');
        expect(optionsButton?.getAttribute('test-tooltip')).toBe(i18n.t('quickSearch.optionsLabel'));
        expect(clearButton.parentElement).toBe(optionsButton?.parentElement);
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

    it('should only check the checkbox for completed tasks', () => {
        const modal = new QuickSearchTasksModal({} as any, () => tasks, vi.fn());
        const incompleteElement = document.createElement('div');
        const completeElement = document.createElement('div');
        const inProgressTask = new TaskBuilder().description('In progress task').status(Status.IN_PROGRESS).build();

        modal.renderSuggestion(inProgressTask, incompleteElement);
        modal.renderSuggestion(releaseCompleted, completeElement);

        expect(incompleteElement.querySelector('input')).toMatchObject({ checked: false });
        expect(incompleteElement.querySelector('input')?.getAttribute('aria-label')).toEqual(
            'Task status: In Progress',
        );
        expect(completeElement.querySelector('input')).toMatchObject({ checked: true });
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

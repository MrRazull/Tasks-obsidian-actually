import moment from 'moment';
import { type App, type EventRef } from 'obsidian';
import { fireEvent, waitFor } from '@testing-library/svelte';
import { TaskPlanningModal } from '../../src/Planning/TaskPlanningModal';
import { Occurrence } from '../../src/Task/Occurrence';
import { Recurrence } from '../../src/Task/Recurrence';
import { Status } from '../../src/Statuses/Status';
import type { Task } from '../../src/Task/Task';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

const { applyTaskLineChangesMock, undoMock } = vi.hoisted(() => ({
    applyTaskLineChangesMock: vi.fn(),
    undoMock: vi.fn(),
}));

vi.mock('../../src/Obsidian/TaskLineChanges', () => ({
    applyTaskLineChanges: applyTaskLineChangesMock,
}));

window.moment = moment;

function makeHost(initialTasks: Task[]) {
    let tasks = initialTasks;
    let cacheUpdateHandler: (() => void) | undefined;
    const cacheRef = {} as EventRef;
    const getMarkdownFiles = vi.fn(() => []);
    const offref = vi.fn();
    const app = {
        loadLocalStorage: () => null,
        saveLocalStorage: vi.fn(),
        vault: {
            getMarkdownFiles,
            cachedRead: async () => '',
        },
        workspace: {
            on: vi.fn((_name: string, handler: () => void) => {
                cacheUpdateHandler = handler;
                return cacheRef;
            }),
            offref,
        },
    } as unknown as App;
    return {
        app,
        getTasks: () => tasks,
        setTasks: (updatedTasks: Task[]) => {
            tasks = updatedTasks;
        },
        triggerCacheUpdate: () => cacheUpdateHandler?.(),
        getMarkdownFiles,
        offref,
    };
}

async function openModal(host: ReturnType<typeof makeHost>) {
    const modal = new TaskPlanningModal(host);
    modal.onOpen();
    await waitFor(() => expect(modal.contentEl.textContent).toContain('My day'));
    return modal;
}

describe('TaskPlanningModal', () => {
    beforeEach(() => {
        applyTaskLineChangesMock.mockReset();
        undoMock.mockReset();
        undoMock.mockResolvedValue(undefined);
        applyTaskLineChangesMock.mockResolvedValue(undoMock);
    });

    it('offers the manual link action for a real task and leaves planning open after cancellation', async () => {
        const task = new TaskBuilder()
            .description('Plan this')
            .path('Plan.md')
            .lineNumber(2)
            .dueDate(moment().format('YYYY-MM-DD'))
            .build();
        const host = makeHost([task]);
        const link = vi.fn(async () => false);
        Object.assign(host.app, {
            plugins: { plugins: { 'obsidian-kanban': { cardNavigation: { canLink: () => true, link } } } },
        });
        const modal = await openModal(host);
        modal.close = vi.fn();
        try {
            const button = modal.contentEl.querySelector<HTMLButtonElement>('.tasks-planning-link-board')!;
            expect(button.getAttribute('aria-label')).toBe('Link to board');
            expect(link).not.toHaveBeenCalled();
            button.click();
            await waitFor(() => expect(button.disabled).toBe(false));
            expect(link).toHaveBeenCalledExactlyOnceWith('Plan.md', task.originalMarkdown, 2);
            expect(modal.close).not.toHaveBeenCalled();
            link.mockResolvedValue(true);
            button.click();
            await waitFor(() => expect(modal.close).toHaveBeenCalledOnce());
        } finally {
            modal.onClose();
        }
    });

    it('renders actual Today and waiting sections plus read-only recurrence predictions', async () => {
        const blocker = new TaskBuilder().description('blocker').id('blocker').build();
        const waiting = new TaskBuilder().description('waiting task').dependsOn(['blocker']).build();
        const due = new TaskBuilder().description('due task').dueDate(moment().format('YYYY-MM-DD')).build();
        const recurrenceRule = Recurrence.fromText({
            recurrenceRuleText: 'every day when done',
            occurrence: new Occurrence({ dueDate: moment().subtract(1, 'day') }),
        });
        const recurring = new TaskBuilder()
            .description('recorded recurring task')
            .dueDate(moment().format('YYYY-MM-DD'))
            .recurrence(recurrenceRule)
            .build();

        const host = makeHost([blocker, waiting, due, recurring]);
        const modal = await openModal(host);
        const content = modal.contentEl.textContent ?? '';

        expect(content).toContain('Due or overdue');
        expect(content).toContain('waiting task');
        expect(content).toContain('Waiting on dependencies');
        expect(content).toContain('Recorded task entries');
        expect(content).toContain('Calendar predictions');
        expect(content).toContain('After completion');
        expect(content).toContain('Predicted occurrences are not written to your notes.');
        modal.onClose();
        expect(host.offref).toHaveBeenCalledOnce();
    });

    it('returns a task to Today after its blocker is actually completed and the cache updates', async () => {
        const blocker = new TaskBuilder().description('blocker').id('blocker').build();
        const followUp = new TaskBuilder().description('follow-up').dependsOn(['blocker']).build();
        const host = makeHost([blocker, followUp]);
        const modal = await openModal(host);

        expect(modal.contentEl.textContent).toContain('Waiting chain');
        const completedBlocker = new TaskBuilder()
            .description('blocker')
            .id('blocker')
            .status(Status.DONE)
            .doneDate(moment().format('YYYY-MM-DD'))
            .build();
        host.setTasks([completedBlocker, followUp]);
        host.triggerCacheUpdate();

        await waitFor(() => {
            expect(modal.contentEl.textContent).toContain('Ready after blockers');
            expect(modal.contentEl.textContent).not.toContain('Waiting chain');
        });
        expect(host.getMarkdownFiles).toHaveBeenCalledOnce();
        modal.onClose();
    });

    it('requires acknowledgement of a due conflict and offers safe undo after applying a replan', async () => {
        const scheduled = new TaskBuilder()
            .description('replan me')
            .scheduledDate('2025-04-01')
            .dueDate('2025-04-02')
            .build();
        const host = makeHost([scheduled]);
        const modal = await openModal(host);
        expect(modal.contentEl.textContent).toContain('Reschedule my day');
        applyTaskLineChangesMock.mockImplementation(async () => {
            host.triggerCacheUpdate();
            return undoMock;
        });
        undoMock.mockImplementation(async () => host.triggerCacheUpdate());
        const dateInput = modal.contentEl.querySelector<HTMLInputElement>('input[type="date"]')!;
        dateInput.value = '2025-04-03';
        const taskSelection = modal.contentEl.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        taskSelection.checked = true;
        await fireEvent.change(taskSelection);
        await fireEvent.click(modal.contentEl.querySelector('button[aria-label="Preview changes"]')!);

        expect(modal.contentEl.textContent).toContain('Due date is before the new scheduled date.');
        const applyButton = modal.contentEl.querySelector<HTMLButtonElement>(
            'button[aria-label="Apply with conflicts"]',
        )!;
        expect(applyButton.disabled).toBe(true);
        const acknowledgement = Array.from(modal.contentEl.querySelectorAll('label')).find((label) =>
            label.textContent?.includes('I understand the due-date conflicts'),
        )!;
        const acknowledgementInput = acknowledgement.querySelector<HTMLInputElement>('input')!;
        acknowledgementInput.checked = true;
        await fireEvent.change(acknowledgementInput);
        expect(applyButton.disabled).toBe(false);

        dateInput.value = '2025-04-05';
        await fireEvent.input(dateInput);
        expect(modal.contentEl.querySelector('button[aria-label="Apply with conflicts"]')).toBeNull();
        await fireEvent.click(modal.contentEl.querySelector('button[aria-label="Preview changes"]')!);
        expect(modal.contentEl.textContent).toContain('2025-04-05');
        const refreshedApplyButton = modal.contentEl.querySelector<HTMLButtonElement>(
            'button[aria-label="Apply with conflicts"]',
        )!;
        const refreshedAcknowledgement = Array.from(modal.contentEl.querySelectorAll('label')).find((label) =>
            label.textContent?.includes('I understand the due-date conflicts'),
        )!;
        const refreshedAcknowledgementInput = refreshedAcknowledgement.querySelector<HTMLInputElement>('input')!;
        refreshedAcknowledgementInput.checked = true;
        await fireEvent.change(refreshedAcknowledgementInput);

        await fireEvent.click(refreshedApplyButton);
        await waitFor(() => expect(applyTaskLineChangesMock).toHaveBeenCalledTimes(1));
        expect(applyTaskLineChangesMock.mock.calls[0][1]).toEqual([
            expect.objectContaining({ task: scheduled, line: expect.stringContaining('2025-04-05') }),
        ]);

        const undoButton = await waitFor(() =>
            modal.contentEl.querySelector<HTMLButtonElement>('button[aria-label="Undo last change"]'),
        );
        await fireEvent.click(undoButton!);
        await waitFor(() => expect(undoMock).toHaveBeenCalledTimes(1));
        modal.onClose();
    });
});

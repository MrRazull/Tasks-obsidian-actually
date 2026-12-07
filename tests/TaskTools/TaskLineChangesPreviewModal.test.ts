import moment from 'moment';
import { waitFor } from '@testing-library/svelte';
import { i18n } from '../../src/i18n/i18n';
import { TaskLineChangesPreviewModal } from '../../src/TaskTools/TaskLineChangesPreviewModal';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

const { applyTaskLineChangesMock, undoMock } = vi.hoisted(() => ({
    applyTaskLineChangesMock: vi.fn(),
    undoMock: vi.fn(),
}));

vi.mock('../../src/Obsidian/TaskLineChanges', () => ({
    applyTaskLineChanges: applyTaskLineChangesMock,
}));

window.moment = moment;

describe('task line changes preview modal', () => {
    beforeEach(() => {
        applyTaskLineChangesMock.mockReset();
        undoMock.mockReset();
        applyTaskLineChangesMock.mockResolvedValue(undoMock);
        undoMock.mockResolvedValue(undefined);
    });

    it('shows every line when a task edit creates a recurrence replacement', () => {
        const task = new TaskBuilder().description('Complete recurring task').build();
        const modal = new TaskLineChangesPreviewModal({
            app: {} as any,
            changes: [
                {
                    task,
                    line: task.originalMarkdown,
                    followingLines: ['- [ ] Complete recurring task 🔁 every week'],
                },
            ],
        });

        modal.onOpen();

        expect(modal.contentEl.querySelector('.tasks-line-change-preview-label')?.textContent).toBe('Before');
        expect(modal.contentEl.querySelectorAll('.tasks-line-change-preview-label')[1]?.textContent).toBe('After');
        expect(modal.contentEl.querySelector('.tasks-line-change-preview-after')?.textContent).toBe(
            `${task.originalMarkdown}\n- [ ] Complete recurring task 🔁 every week`,
        );
    });

    it('uses the Russian plural form for the localized preview count', async () => {
        const previousLanguage = i18n.language;
        await i18n.changeLanguage('ru');
        try {
            const firstTask = new TaskBuilder().description('First task').build();
            const secondTask = new TaskBuilder().description('Second task').build();
            const modal = new TaskLineChangesPreviewModal({
                app: {} as any,
                changes: [
                    { task: firstTask, line: `${firstTask.originalMarkdown} Update` },
                    { task: secondTask, line: `${secondTask.originalMarkdown} Update` },
                ],
            });
            modal.onOpen();

            expect(modal.contentEl.querySelector('.tasks-line-change-preview-count')?.textContent).toBe(
                'Изменятся 2 исходные задачи.',
            );
        } finally {
            await i18n.changeLanguage(previousLanguage);
        }
    });

    it('shows each stage clearly and ignores repeated apply and undo clicks', async () => {
        const focusSpy = vi.spyOn(HTMLButtonElement.prototype, 'focus');
        const task = new TaskBuilder().description('Update a task').build();
        const modal = new TaskLineChangesPreviewModal({
            app: {} as any,
            changes: [{ task, line: `${task.originalMarkdown} Follow up` }],
        });
        modal.onOpen();

        expect(modal.contentEl.querySelector('.tasks-line-change-preview-count')?.textContent).toBe(
            '1 source task will change.',
        );
        expect(
            modal.contentEl
                .querySelector('.tasks-line-change-preview-buttons')
                ?.classList.contains('modal-button-container'),
        ).toBe(true);
        const apply = modal.contentEl.querySelector<HTMLButtonElement>(
            '.tasks-line-change-preview-buttons button.mod-cta',
        )!;

        let finishApply!: (undo: () => Promise<void>) => void;
        applyTaskLineChangesMock.mockImplementation(() => new Promise((resolve) => (finishApply = resolve)));
        apply.click();
        apply.click();
        expect(apply.disabled).toBe(true);
        expect(applyTaskLineChangesMock).toHaveBeenCalledTimes(1);

        finishApply(undoMock);
        await waitFor(() => expect(modal.titleEl.textContent).toBe('Changes saved.'));
        expect(modal.titleEl.getAttribute('role')).toBe('status');
        expect(modal.contentEl.textContent).not.toContain('Changes saved.');
        const successButtons = Array.from(modal.contentEl.querySelectorAll('button'));
        expect(successButtons).toHaveLength(2);
        expect(successButtons[1].classList.contains('mod-cta')).toBe(true);
        expect(focusSpy.mock.contexts[focusSpy.mock.contexts.length - 1]).toBe(successButtons[1]);
        focusSpy.mockRestore();

        let finishUndo!: () => void;
        undoMock.mockImplementation(() => new Promise<void>((resolve) => (finishUndo = () => resolve())));
        const undo = modal.contentEl.querySelector<HTMLButtonElement>('button')!;
        undo.click();
        undo.click();
        expect(undo.disabled).toBe(true);
        expect(undoMock).toHaveBeenCalledTimes(1);

        finishUndo();
        await waitFor(() => expect(modal.titleEl.textContent).toBe('Changes undone.'));
        expect(modal.titleEl.getAttribute('role')).toBe('status');
        expect(modal.contentEl.querySelectorAll('button')).toHaveLength(1);
        expect(modal.contentEl.querySelector('button')?.classList.contains('mod-cta')).toBe(true);
    });

    it('keeps the preview actions and a persistent message when applying hits a conflict', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const task = new TaskBuilder().description('Update a task').build();
        const modal = new TaskLineChangesPreviewModal({
            app: {} as any,
            changes: [{ task, line: `${task.originalMarkdown} Follow up` }],
        });
        modal.onOpen();
        applyTaskLineChangesMock.mockRejectedValue(new Error('A task changed. Refresh and preview it again.'));

        modal.contentEl.querySelector<HTMLButtonElement>('.tasks-line-change-preview-buttons button.mod-cta')!.click();
        await waitFor(() =>
            expect(modal.contentEl.querySelector('.tasks-line-change-preview-error')?.textContent).toContain(
                'A task changed',
            ),
        );

        expect(modal.contentEl.querySelectorAll('.tasks-line-change-preview-buttons button')).toHaveLength(2);
        expect(
            modal.contentEl.querySelector<HTMLButtonElement>('.tasks-line-change-preview-buttons button.mod-cta')
                ?.disabled,
        ).toBe(false);
        errorSpy.mockRestore();
    });
});

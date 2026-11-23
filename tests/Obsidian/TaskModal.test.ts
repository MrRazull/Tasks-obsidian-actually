import { fireEvent, waitFor } from '@testing-library/svelte';
import { type App, Modal } from 'obsidian';
import { taskFromLine } from '../../src/Commands/CreateOrEditTaskParser';
import { TaskModal } from '../../src/Obsidian/TaskModal';
import type { Task } from '../../src/Task/Task';
import { EditableTask } from '../../src/ui/EditableTask';

function makeModal() {
    const task = taskFromLine({ line: '- [ ] Check release notes', path: 'Release.md' });
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const modal = new TaskModal({
        app: {} as App,
        task,
        allTasks: [],
        onSaveSettings: async () => {},
        onSubmit,
        onCancel,
    });
    vi.spyOn(Modal.prototype, 'close').mockImplementation(function (this: Modal) {
        this.onClose();
    });
    return { modal, task, onSubmit, onCancel };
}

describe('Task modal dismissal', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('notifies the caller when dismissed directly', () => {
        const { modal, task, onSubmit, onCancel } = makeModal();

        modal.close();
        modal.onSubmit([task]);

        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('notifies the caller when the cancel button submits an empty result', () => {
        const { modal, onSubmit, onCancel } = makeModal();

        modal.onSubmit([]);

        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('delivers the saved task once', () => {
        const { modal, task, onSubmit, onCancel } = makeModal();

        modal.onSubmit([task]);
        modal.onSubmit([task]);

        expect(onSubmit).toHaveBeenCalledExactlyOnceWith([task]);
        expect(onCancel).not.toHaveBeenCalled();
    });

    it('keeps the edit open until its save has finished', async () => {
        const { modal, task, onSubmit, onCancel } = makeModal();
        let finishSave: (tasks: Task[]) => void = () => {};
        const pendingSave = new Promise<Task[]>((resolve) => {
            finishSave = resolve;
        });
        const applyEdits = vi.spyOn(EditableTask.prototype, 'applyEdits').mockReturnValue(pendingSave);
        modal.onOpen();

        expect(modal.titleEl.textContent).toBe('Edit task');
        const save = modal.contentEl.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        expect(save.textContent?.trim()).toBe('Save changes');
        await fireEvent.submit(save.form!);
        await fireEvent.submit(save.form!);
        expect(applyEdits).toHaveBeenCalledTimes(1);
        expect(save.disabled).toBe(true);
        modal.close();

        expect(onCancel).not.toHaveBeenCalled();
        expect(modal.contentEl.contains(save)).toBe(true);

        finishSave([task]);
        await waitFor(() => expect(onSubmit).toHaveBeenCalledExactlyOnceWith([task]));
        expect(onCancel).not.toHaveBeenCalled();
        expect(modal.contentEl.contains(save)).toBe(false);
    });
});

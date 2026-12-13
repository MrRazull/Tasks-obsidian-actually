import { fireEvent, waitFor } from '@testing-library/svelte';
import { type App, Modal, type TFile } from 'obsidian';
import moment from 'moment';
import { taskFromLine } from '../../src/Commands/CreateOrEditTaskParser';
import { TaskModal } from '../../src/Obsidian/TaskModal';
import { Task } from '../../src/Task/Task';
import { TaskLocation } from '../../src/Task/TaskLocation';
import { TasksFile } from '../../src/Scripting/TasksFile';
import type { TaskLineChange } from '../../src/Obsidian/TaskLineChanges';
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

    it('offers field settings by name and distinguishes a preview from a direct save', () => {
        const { task } = makeModal();
        const modal = new TaskModal({
            app: {} as App,
            task,
            allTasks: [],
            previewDependencies: true,
            onSaveSettings: async () => {},
            onSubmit: vi.fn(),
        });
        modal.onOpen();
        const fields = modal.contentEl.querySelector<HTMLButtonElement>('.tasks-modal-fields-button')!;
        expect(fields.textContent?.trim()).toBe('Choose fields');
        expect(fields.type).toBe('button');
        expect(modal.contentEl.querySelector('button[type="submit"]')?.textContent?.trim()).toBe('Review changes');
        modal.onClose();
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

describe('Linked task writes during a form submission', () => {
    // The real status transition reads the date via Obsidian, even for an open task.
    beforeEach(() => {
        vi.stubGlobal('moment', moment);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    async function openSubmission(mode: 'late' | 'concurrent' | 'error' | 'preview' | 'success' | 'second') {
        const original = '- [ ] Related\r\nKeep this line\r\n';
        const notes = new Map([
            ['Related.md', original],
            ['Second.md', '- [ ] Second'],
        ]);
        let valid = true;
        const process = vi.fn(async (file: TFile, change: (text: string) => string) => {
            if (file.path === 'Second.md' && mode === 'second') throw new Error('Second write refused');
            const result = change(notes.get(file.path)!);
            notes.set(file.path, result);
            if (mode === 'late' || mode === 'concurrent') valid = false;
            if (mode === 'concurrent') notes.set(file.path, 'Someone else edited the note');
            return result;
        });
        const app = {
            vault: {
                getFileByPath: (path: string) => ({ path, extension: 'md' }),
                read: async (file: TFile) => notes.get(file.path),
                process,
            },
            metadataCache: { getFileCache: () => null },
        } as unknown as App;
        const task = taskFromLine({ line: '- [ ] Original', path: 'Source.md' });
        const linked = [...notes].map(([path, text]) =>
            Task.fromLine({
                line: text.split('\r\n')[0],
                taskLocation: new TaskLocation(new TasksFile(path), 0, 0, 0, null),
                fallbackDate: null,
            })!,
        );
        const onSubmit = vi.fn(async (_updated: Task[], _links?: TaskLineChange[]) => {
            if (mode === 'error') throw new Error('Primary write refused');
        });
        const modal = new TaskModal({
            app,
            task,
            allTasks: [task, ...linked],
            onSaveSettings: async () => {},
            onSubmit,
            previewDependencies: mode === 'preview',
            canSubmit: () => valid,
        });
        const close = vi.spyOn(modal, 'close');
        const prepare = EditableTask.prototype.applyEdits;
        vi.spyOn(EditableTask.prototype, 'applyEdits').mockImplementation(function (
            this: EditableTask,
            source,
            all,
            changes,
        ) {
            this.blocking = mode === 'second' ? linked : [linked[0]];
            return prepare.call(this, source, all, changes);
        });
        modal.onOpen();
        const description = modal.contentEl.querySelector<HTMLTextAreaElement>('#description')!;
        await fireEvent.input(description, { target: { value: 'Still here' } });
        await fireEvent.submit(modal.contentEl.querySelector('form')!);
        await waitFor(() => {
            if (mode === 'preview' || mode === 'success') expect(close).toHaveBeenCalledOnce();
            else expect(modal.contentEl.querySelector('[role="alert"]')).not.toBeNull();
        });
        return { original, notes, process, onSubmit, modal, description };
    }

    it.each(['late', 'error', 'second'] as const)(
        'rolls back earlier writes byte-for-byte on %s failure',
        async (mode) => {
            const { notes, original, process, onSubmit, modal, description } = await openSubmission(mode);
            expect(notes.get('Related.md')).toBe(original);
            expect(notes.get('Second.md')).toBe('- [ ] Second');
            expect(process).toHaveBeenCalledTimes(mode === 'second' ? 3 : 2);
            expect(onSubmit).toHaveBeenCalledTimes(mode === 'error' ? 1 : 0);
            expect(description.value).toBe('Still here');
            modal.onClose();
        },
    );

    it('never rolls a linked note back over another edit and lists the file', async () => {
        const { notes, modal, description } = await openSubmission('concurrent');
        expect(notes.get('Related.md')).toBe('Someone else edited the note');
        expect(modal.contentEl.querySelector('.tasks-modal-source-conflict')?.textContent).toContain('Related.md');
        expect(modal.contentEl.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
        expect(description.value).toBe('Still here');
        modal.onClose();
    });

    it('previews the complete batch without writing a dependency first', async () => {
        const { process, onSubmit, modal } = await openSubmission('preview');
        expect(process).not.toHaveBeenCalled();
        const [[tasks, links]] = onSubmit.mock.calls;
        expect(tasks[0].id).toBeTruthy();
        expect(links![0].line).toContain(tasks[0].id);
        modal.onClose();
    });

    it('keeps the assigned ID consistent across a successful save', async () => {
        const { notes, onSubmit, modal } = await openSubmission('success');
        const id = onSubmit.mock.calls[0][0][0].id;
        expect(id).toBeTruthy();
        expect(notes.get('Related.md')).toContain(id);
        modal.onClose();
    });
});

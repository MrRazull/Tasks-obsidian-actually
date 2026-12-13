import { fireEvent, waitFor } from '@testing-library/svelte';
import { type App, type Editor, MarkdownView } from 'obsidian';
import { createOrEdit } from '../../src/Commands/CreateOrEdit';
import { taskFromLine } from '../../src/Commands/CreateOrEditTaskParser';
import { TaskModal } from '../../src/Obsidian/TaskModal';
import type { Task } from '../../src/Task/Task';
import { EditableTask } from '../../src/ui/EditableTask';
import { createTFile } from '../__mocks__/obsidian';

function openForm(lines: string[], lineNumber: number) {
    const file = createTFile('Source.md');
    const setLine = vi.fn((index: number, text: string) => {
        lines[index] = text;
    });
    const editor = {
        getCursor: () => ({ line: lineNumber, ch: 0 }),
        getValue: () => lines.join('\n'),
        getLine: (index: number) => lines[index],
        setLine,
    } as unknown as Editor;
    const view: MarkdownView = Object.assign(Object.create(MarkdownView.prototype), { file, editor });
    const getFileByPath = vi.fn((path: string) => (path === file.path ? file : null));
    const openFile = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const workspace = { getLeaf: () => ({ openFile }) };
    const app = { vault: { getFileByPath }, workspace } as unknown as App;
    const open = vi.spyOn(TaskModal.prototype, 'open').mockImplementation(() => {});
    createOrEdit(false, editor, view, app, [], async () => {});
    const modal = open.mock.contexts[0] as TaskModal;

    const submit = () => modal.onSubmit([taskFromLine({ line: '- [ ] Updated', path: file.path })]);
    return { file, getFileByPath, modal, openFile, setLine, submit };
}

describe('Create or edit task in the source editor', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it.each(['- [ ] Original', ''])('saves an unchanged original line %j', (original) => {
        const lines = ['Title', original, 'Footer'];
        const { submit } = openForm(lines, 1);
        submit();
        expect(lines).toEqual(['Title', '- [ ] Updated', 'Footer']);
    });

    it('preserves independent edits to other lines when the task still has a unique position', () => {
        const lines = ['Title', '- [ ] Original', 'Footer'];
        const { submit } = openForm(lines, 1);
        lines[2] = 'Updated footer';
        submit();
        expect(lines).toEqual(['Title', '- [ ] Updated', 'Updated footer']);
    });

    it.each(['Concurrent paragraph', '- [ ] Original'])('keeps an inserted %j and the draft', (inserted) => {
        const lines = ['Title', '- [ ] Original', 'Footer'];
        const { modal, submit } = openForm(lines, 1);
        const close = vi.spyOn(modal, 'close');
        lines.splice(1, 0, inserted);
        submit();
        expect(lines).toEqual(['Title', inserted, '- [ ] Original', 'Footer']);
        expect(close).not.toHaveBeenCalled();
    });

    it('checks for a conflict before applying edits to linked tasks', async () => {
        const lines = ['Title', '- [ ] Original'];
        const { file, modal, openFile, setLine } = openForm(lines, 1);
        const apply = vi.spyOn(EditableTask.prototype, 'applyEdits');
        const writeText = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        modal.onOpen();
        const description = modal.contentEl.querySelector<HTMLTextAreaElement>('#description')!;
        await fireEvent.input(description, { target: { value: 'My draft' } });
        lines[1] = 'Concurrent paragraph';
        const button = modal.contentEl.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        await fireEvent.submit(button.form!);
        expect(apply).not.toHaveBeenCalled();
        expect(setLine).not.toHaveBeenCalled();
        expect(modal.contentEl.querySelector('[role="alert"]')?.textContent).toContain(
            'Your edits are still in this form',
        );
        const versions = modal.contentEl.querySelectorAll('.tasks-modal-source-conflict pre');
        expect(Array.from(versions, (version) => version.textContent)).toEqual([
            '- [ ] Original',
            lines[1],
            '- [ ] My draft',
        ]);
        const [copy, copyAndOpen] = Array.from(
            modal.contentEl.querySelectorAll<HTMLButtonElement>('.tasks-modal-source-conflict button'),
        );

        writeText.mockRejectedValueOnce(new Error('Clipboard unavailable'));
        await fireEvent.click(copyAndOpen!);
        expect(openFile).not.toHaveBeenCalled();
        expect(modal.contentEl.querySelector('[role="status"]')?.textContent).toContain('Could not copy');
        expect(description.value).toBe('My draft');

        await fireEvent.click(copy!);
        expect(writeText).toHaveBeenLastCalledWith('- [ ] My draft');
        expect(modal.contentEl.querySelector('[role="status"]')?.textContent).toContain('copied as Markdown');

        openFile.mockRejectedValueOnce(new Error('Note could not be opened'));
        await fireEvent.click(copyAndOpen!);
        await waitFor(() =>
            expect(modal.contentEl.querySelector('[role="status"]')?.textContent).toContain('note could not be opened'),
        );
        expect(description.value).toBe('My draft');

        const close = vi.spyOn(modal, 'close');
        await fireEvent.click(copyAndOpen!);
        expect(openFile).toHaveBeenLastCalledWith(file);
        await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
        expect(apply).not.toHaveBeenCalled();
        expect(setLine).not.toHaveBeenCalled();
        modal.onClose();
    });

    it('shows the same conflict when the source changes after applying dependencies', async () => {
        const lines = ['Title', '- [ ] Original'];
        const { modal, setLine } = openForm(lines, 1);
        const task = taskFromLine({ line: '- [ ] Updated', path: 'Source.md' });
        let finishSave!: (tasks: Task[]) => void;
        vi.spyOn(EditableTask.prototype, 'applyEdits').mockReturnValue(
            new Promise<Task[]>((resolve) => {
                finishSave = resolve;
            }),
        );
        modal.onOpen();
        const description = modal.contentEl.querySelector<HTMLTextAreaElement>('#description')!;
        await fireEvent.input(description, { target: { value: 'My draft' } });
        const form = modal.contentEl.querySelector('form')!;
        await fireEvent.submit(form);
        lines[1] = '- [ ] Another edit';
        finishSave([task]);

        await waitFor(() => expect(modal.contentEl.querySelector('[role="alert"]')).not.toBeNull());
        expect(setLine).not.toHaveBeenCalled();
        expect(description.value).toBe('My draft');
        expect(modal.contentEl.contains(form)).toBe(true);
        modal.onClose();
    });

    it.each(['~~~md', '\x60\x60\x60', '<!--', '%%', '> ~~~'])(
        'rejects a new %s block around the original',
        (opening) => {
            const lines = ['Title', '- [ ] Original', 'Footer'];
            const { submit, setLine } = openForm(lines, 1);
            lines[0] = opening;
            submit();
            expect(setLine).not.toHaveBeenCalled();
        },
    );

    it('rejects unchanged duplicates at the original position', () => {
        const { submit, setLine } = openForm(['- [ ] Original', '- [ ] Original'], 0);
        submit();
        expect(setLine).not.toHaveBeenCalled();
    });

    it('rejects a replaced file at the same path', () => {
        const lines = ['- [ ] Original'];
        const { file, getFileByPath, submit, setLine } = openForm(lines, 0);
        getFileByPath.mockReturnValue(createTFile(file.path));
        submit();
        expect(setLine).not.toHaveBeenCalled();
    });
});

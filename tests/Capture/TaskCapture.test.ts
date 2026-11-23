import type { Editor, EditorPosition } from 'obsidian';
import { insertTaskLine } from '../../src/Capture/TaskCaptureHelpers';

describe('insertTaskLine', () => {
    it('inserts a task marker at the cursor and leaves the cursor in the title', () => {
        const cursor: EditorPosition = { line: 2, ch: 8 };
        const editor = {
            getCursor: vi.fn(() => cursor),
            replaceRange: vi.fn(),
            setCursor: vi.fn(),
            focus: vi.fn(),
        } as unknown as Editor;

        insertTaskLine(editor);

        expect(editor.replaceRange).toHaveBeenCalledWith('- [ ] ', cursor, cursor);
        expect(editor.setCursor).toHaveBeenCalledWith({ line: 2, ch: 14 });
        expect(editor.focus).toHaveBeenCalledOnce();
    });

    it('replaces a selected slash command with the task marker', () => {
        const from = { line: 0, ch: 4 };
        const to = { line: 0, ch: 12 };
        const editor = {
            getCursor: vi.fn(),
            replaceRange: vi.fn(),
            setCursor: vi.fn(),
            focus: vi.fn(),
        } as unknown as Editor;

        insertTaskLine(editor, from, to);

        expect(editor.replaceRange).toHaveBeenCalledWith('- [ ] ', from, to);
        expect(editor.setCursor).toHaveBeenCalledWith({ line: 0, ch: 10 });
    });
});

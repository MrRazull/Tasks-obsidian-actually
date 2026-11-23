import type { Editor, EditorPosition } from 'obsidian';

export const TASK_PREFIX = '- [ ] ';

/** Insert a Markdown task marker and leave the cursor in the task description. */
export function insertTaskLine(editor: Editor, from?: EditorPosition, to?: EditorPosition): void {
    const start = from ?? editor.getCursor('from');
    const end = to ?? editor.getCursor('to');
    editor.replaceRange(TASK_PREFIX, start, end);
    editor.setCursor({ line: start.line, ch: start.ch + TASK_PREFIX.length });
    editor.focus();
}

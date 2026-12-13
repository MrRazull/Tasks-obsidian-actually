import { App, Editor, MarkdownView, View } from 'obsidian';
import { TaskModal } from '../Obsidian/TaskModal';
import type { Task } from '../Task/Task';
import { DateFallback } from '../DateTime/DateFallback';
import { editableMarkdownLines } from './CreateOrEditContext';
import { taskFromLine } from './CreateOrEditTaskParser';

export const createOrEdit = (
    checking: boolean,
    editor: Editor,
    view: View,
    app: App,
    allTasks: Task[],
    onSaveSettings: () => Promise<void>,
) => {
    if (checking) {
        return view instanceof MarkdownView;
    }

    if (!(view instanceof MarkdownView)) {
        // Should never happen due to check above.
        return;
    }

    const file = view.file;
    if (!file) {
        return;
    }

    const path = file.path;
    const cursorPosition = editor.getCursor();
    const lineNumber = cursorPosition.line;
    const line = editor.getLine(lineNumber);
    const originalDocument = editor.getValue();
    const task = taskFromLine({ line, path });

    const sameSource = () =>
        view.file === file && file.path === path && view.editor === editor && app.vault.getFileByPath(path) === file;
    const validTarget = (document: string) => {
        const lines = document.split(/\r\n|\n|\r/);
        if (lines[lineNumber] !== line) return false;
        const matches = editableMarkdownLines(lines, line);
        if (!line.trim()) return document === originalDocument && matches.includes(lineNumber);
        return matches.length === 1 && matches[0] === lineNumber;
    };
    const validOriginal = validTarget(originalDocument);
    const canSubmit = (): boolean => validOriginal && sameSource() && validTarget(editor.getValue());

    const onSubmit = (updatedTasks: Task[]): void => {
        const serialized = DateFallback.removeInferredStatusIfNeeded(task, updatedTasks)
            .map((task: Task) => task.toFileLineString())
            .join('\n');
        editor.setLine(lineNumber, serialized);
    };

    // Need to create a new instance every time, as cursor/task can change.
    const taskModal = new TaskModal({
        app,
        task,
        onSaveSettings,
        onSubmit,
        canSubmit,
        compareSource: () => ({
            original: line,
            current: sameSource() ? editor.getValue().split(/\r\n|\n|\r/)[lineNumber] : undefined,
        }),
        openConflictSource: async () => {
            if (app.vault.getFileByPath(file.path) !== file) {
                throw new Error('The original note is unavailable.');
            }
            await app.workspace.getLeaf(false).openFile(file);
        },
        allTasks,
    });
    taskModal.open();
};

import type { App, Editor, Menu, TFile } from 'obsidian';
import type TasksPlugin from '../main';
import { GlobalFilter } from '../Config/GlobalFilter';
import { TaskRegularExpressions } from '../Task/TaskRegularExpressions';
import { type BoardSource, boardActionFor, boardActionLabel, runBoardAction } from '../ui/BoardNavigation';

// Command visibility reads only the line under the cursor. Kanban validates the
// source again against the actual file before committing a confirmed link.
function taskAtCursor(editor: Editor, file: TFile | null): BoardSource | undefined {
    if (!file || file.extension !== 'md') return;
    const position = editor.getCursor().line;
    const line = editor.getLine(position);
    const match = TaskRegularExpressions.taskRegex.exec(line);
    if (!match) return;
    const body = match[4].trim().replace(TaskRegularExpressions.blockLinkRegex, '').trim();
    if (!body || !GlobalFilter.getInstance().includedIn(body)) return;
    return { path: file.path, originalMarkdown: line, taskLocation: { sourceLineNumber: position } };
}

export function registerBoardCommands(plugin: TasksPlugin): void {
    for (const action of ['link', 'open'] as const) {
        plugin.addCommand({
            id: action === 'link' ? 'link-task-to-board' : 'show-task-on-board',
            name: boardActionLabel(action),
            icon: action === 'link' ? 'link-2' : 'columns-3',
            editorCheckCallback: (checking, editor, info) => {
                const task = taskAtCursor(editor, info.file);
                if (!task || boardActionFor(plugin.app, task) !== action) return false;
                if (!checking) void runBoardAction(plugin.app, task, action);
                return true;
            },
        });
    }
}

export function addBoardMenu(app: App, menu: Menu, editor: Editor, file: TFile): void {
    const task = taskAtCursor(editor, file);
    if (!task) return;
    const action = boardActionFor(app, task);
    if (!action) return;
    menu.addItem((item) =>
        item
            .setIcon(action === 'link' ? 'link-2' : 'columns-3')
            .setTitle(boardActionLabel(action))
            .onClick(() => {
                void runBoardAction(app, task, action);
            }),
    );
}

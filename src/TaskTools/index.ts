import { MarkdownView, Notice, type TFile } from 'obsidian';
import type TasksPlugin from '../main';
import { TasksFile } from '../Scripting/TasksFile';
import { i18n } from '../i18n/i18n';
import { TaskIntegrityInspectorModal } from './TaskIntegrityInspectorModal';
import { TaskQueryPreviewModal } from './TaskQueryPreviewModal';

/** Register the task preview and integrity-inspector commands from the plugin entry point. */
export function registerTaskTools(plugin: TasksPlugin): void {
    plugin.addCommand({
        id: 'task-query-preview',
        name: i18n.t('taskTools.queryPreview'),
        icon: 'git-compare',
        callback: () => {
            const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
            const activeFile = view?.file;
            const cursorLine = view?.editor.getCursor().line;
            if (!view || !activeFile || cursorLine === undefined) {
                new Notice('Tasks: Open a Markdown Tasks query block to preview its changes.');
                return;
            }

            const queryBlock = findTasksQueryBlock(view.editor.getValue(), cursorLine);
            if (!queryBlock) {
                new Notice('Tasks: Place the cursor inside a ```tasks query block to preview changes.');
                return;
            }

            const tasksFile = createTasksFile(plugin, activeFile);
            new TaskQueryPreviewModal({
                app: plugin.app,
                tasks: plugin.getTasks(),
                currentSource: queryBlock,
                tasksFile,
            }).open();
        },
    });

    plugin.addCommand({
        id: 'task-integrity-inspector',
        name: i18n.t('taskTools.integrityInspector'),
        icon: 'scan-search',
        callback: () =>
            new TaskIntegrityInspectorModal({
                app: plugin.app,
                tasks: plugin.getTasks(),
            }).open(),
    });
}

/** Locate the Tasks code block containing the zero-based cursor line. */
export function findTasksQueryBlock(markdown: string, cursorLine: number): string | undefined {
    const lines = markdown.split(/\r\n|\n|\r/);
    let openingLine = -1;
    let closingLine = -1;
    for (let line = Math.min(cursorLine, lines.length - 1); line >= 0; line--) {
        if (/^\s*```tasks\s*$/i.test(lines[line])) {
            openingLine = line;
            break;
        }
        if (/^\s*```/.test(lines[line])) {
            return undefined;
        }
    }
    if (openingLine < 0) {
        return undefined;
    }
    for (let line = openingLine + 1; line < lines.length; line++) {
        if (/^\s*```\s*$/.test(lines[line])) {
            closingLine = line;
            break;
        }
    }
    if (closingLine < 0 || cursorLine <= openingLine || cursorLine >= closingLine) {
        return undefined;
    }
    return lines.slice(openingLine + 1, closingLine).join('\n');
}

function createTasksFile(plugin: TasksPlugin, file: TFile): TasksFile {
    return new TasksFile(file.path, plugin.app.metadataCache.getFileCache(file) ?? undefined, file);
}

export { TaskIntegrityInspectorModal } from './TaskIntegrityInspectorModal';
export { inspectTaskIntegrity, taskWithSuggestedFix } from './TaskIntegrityInspector';
export { TaskLineChangesPreviewModal } from './TaskLineChangesPreviewModal';
export { TaskQueryPreviewModal } from './TaskQueryPreviewModal';
export { previewTaskMembership, previewTaskQueryChanges } from './TaskQueryPreview';
export { taskWithAppendedUpdate } from './TaskUpdate';
export { TaskUpdateModal } from './TaskUpdateModal';

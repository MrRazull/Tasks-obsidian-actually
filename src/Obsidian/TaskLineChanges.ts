import { Mutex } from 'async-mutex';
import type { App, TFile, Vault } from 'obsidian';
import type { Task } from '../Task/Task';
import { findLineNumberOfTaskToToggle } from './File';

export interface TaskLineChange {
    task: Task;
    line: string;
    /** Additional lines returned by the standard Tasks recurrence editor. */
    followingLines?: readonly string[];
}

interface FileChange {
    file: TFile;
    before: string;
    after: string;
}

const taskEdits = new Mutex();

function changeMarkdown(app: App, file: TFile, markdown: string, changes: TaskLineChange[]): string {
    // Keep separators as separate tokens, including CRLF and a final newline.
    const parts = markdown.split(/(\r\n|\n|\r)/);
    const lines = parts.filter((_, index) => index % 2 === 0);
    const listItems = app.metadataCache.getFileCache(file)?.listItems ?? [];
    const changedLines = new Set<number>();

    for (const { task, line, followingLines = [] } of changes) {
        const originalMarkdown = task.originalMarkdown.replace(/\r$/, '');
        const replacement = [line, ...followingLines].map((value) => value.replace(/\r$/, ''));
        if (!originalMarkdown.trim() || replacement.some((value) => !value.trim() || /[\r\n]/.test(value))) {
            throw new Error('Tasks: Expected individual nonempty task lines in ' + file.path + '.');
        }
        const location = findLineNumberOfTaskToToggle(
            { originalMarkdown, taskLocation: task.taskLocation },
            lines,
            listItems,
            () => {},
        );
        if (location === undefined || lines[location] !== originalMarkdown) {
            throw new Error(`Tasks: A task changed in ${file.path}. Refresh and preview it again.`);
        }
        if (changedLines.has(location)) {
            throw new Error(`Tasks: The same line in ${file.path} was selected twice.`);
        }
        changedLines.add(location);
        const separator = parts[location * 2 + 1] ?? parts[location * 2 - 1] ?? '\n';
        parts[location * 2] = replacement.join(separator);
    }

    return parts.join('');
}

async function writeChecked(vault: Vault, { file, before, after }: FileChange): Promise<void> {
    await vault.process(file, (contents) => {
        if (contents !== before) {
            throw new Error(`Tasks: ${file.path} changed while the edit was being applied.`);
        }
        return after;
    });
}

function invert(change: FileChange): FileChange {
    return { file: change.file, before: change.after, after: change.before };
}

async function commit(vault: Vault, changes: FileChange[]): Promise<void> {
    const applied: FileChange[] = [];
    try {
        for (const change of changes) {
            await writeChecked(vault, change);
            applied.push(change);
        }
    } catch (error) {
        const failures: unknown[] = [];
        for (const change of applied.reverse()) {
            try {
                await writeChecked(vault, invert(change));
            } catch (rollbackError) {
                failures.push(rollbackError);
            }
        }
        if (failures.length) {
            const details = [error, ...failures].map(String).join('\n');
            throw new Error(`Tasks: Some edits could not be reversed.\n${details}`);
        }
        throw error;
    }
}

/**
 * Applies the previewed task-line replacements to their source notes.
 * Undo compares the saved contents first, so a later note edit always wins.
 */
export async function applyTaskLineChanges(app: App, changes: TaskLineChange[]): Promise<() => Promise<void>> {
    return taskEdits.runExclusive(async () => {
        const grouped = new Map<string, { file: TFile; changes: TaskLineChange[] }>();
        for (const change of changes) {
            const { task } = change;
            const file = task.file.tFile ?? app.vault.getFileByPath(task.path);
            if (!file || file.extension !== 'md') {
                throw new Error(`Tasks: A Markdown source is required for ${task.path}.`);
            }
            const group = grouped.get(file.path);
            if (group) {
                group.changes.push(change);
            } else {
                grouped.set(file.path, { file, changes: [change] });
            }
        }

        // Validate all tasks before the first write.
        const edits: FileChange[] = [];
        for (const { file, changes } of grouped.values()) {
            const before = await app.vault.read(file);
            const after = changeMarkdown(app, file, before, changes);
            if (after !== before) {
                edits.push({ file, before, after });
            }
        }
        await commit(app.vault, edits);

        let undone = false;
        return () =>
            taskEdits.runExclusive(async () => {
                if (!undone) {
                    await commit(app.vault, edits.map(invert));
                    undone = true;
                }
            });
    });
}

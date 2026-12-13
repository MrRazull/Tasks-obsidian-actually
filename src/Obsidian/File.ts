import { type ListItemCache, MetadataCache, Notice, TFile, Vault, Workspace } from 'obsidian';
import { editableMarkdownLines } from '../Commands/CreateOrEditContext';
import { type MockListItemCache, type MockTask, saveMockDataForTesting } from '../lib/MockDataCreator';
import type { ListItem } from '../Task/ListItem';
import type { Task } from '../Task/Task';
import { logging } from '../lib/logging';
import { logEndOfTaskEdit, logStartOfTaskEdit } from '../lib/LogTasksHelper';

let metadataCache: MetadataCache | undefined;
let vault: Vault | undefined;
let workspace: Workspace | undefined;

const supportedFileExtensions = ['md'];

function getFileLogger() {
    // For logging to actually produce debug output when enabled in settings,
    // it appears that the logger cannot be created until execution time.
    return logging.getLogger('tasks.File');
}

export type ErrorLoggingFunction = (message: string) => void;

export const initializeFile = ({
    metadataCache: newMetadataCache,
    vault: newVault,
    workspace: newWorkspace,
}: {
    metadataCache: MetadataCache;
    vault: Vault;
    workspace: Workspace;
}) => {
    metadataCache = newMetadataCache;
    vault = newVault;
    workspace = newWorkspace;
};

/**
 * Replaces the original task with one or more new tasks.
 *
 * If you pass more than one replacement task, all subsequent tasks in the same
 * section must be re-rendered, as their section indexes change. Assuming that
 * this is done faster than user interaction in practice.
 *
 * In addition, this function is meant to be called with reasonable confidence
 * that the {@code originalTask} is unmodified and at the exact same section and
 * sectionIdx in the source file it was originally found in. It will fail otherwise.
 *
 * If this might be called in a callback some time after the originalTask object was
 * created, it is recommended that originalTask's {@link TasksFile} has its tFile populated.
 * This will allow edits to be saved even if the task's Markdown file has been renamed
 * since the task was originally created.
 */
export const replaceTaskWithTasks = async ({
    originalTask,
    newTasks,
    strict = false,
}: {
    strict?: boolean;
    originalTask: ListItem;
    newTasks: ListItem | ListItem[];
}): Promise<void> => {
    if (vault === undefined || metadataCache === undefined || workspace === undefined) {
        if (strict) throw new Error('Tasks: cannot use File before initializing it.');
        errorAndNotice('Tasks: cannot use File before initializing it.');
        return;
    }

    if (!Array.isArray(newTasks)) {
        newTasks = [newTasks];
    }

    const logger = getFileLogger();
    const codeLocation = 'replaceTaskWithTasks()';
    logStartOfTaskEdit(logger, codeLocation, originalTask);
    logEndOfTaskEdit(logger, codeLocation, newTasks);

    await tryRepetitive({
        originalTask,
        newTasks,
        vault,
        metadataCache,
        workspace,
        previousTries: 0,
        strict,
    });
};

/**
 * @todo Unify this with {@link showError} in EditorSuggestorPopup.ts
 * @param message
 */
function errorAndNotice(message: string) {
    console.error(message);
    new Notice(message, 15000);
}

function warnAndNotice(message: string) {
    console.warn(message);
    new Notice(message, 10000);
}

function debugLog(message: string) {
    const logger = getFileLogger();
    logger.debug(message);
}

// When this exception is thrown, it is meant to indicate that the caller should consider to try the operation
// again soon
class WarningWorthRetrying extends Error {}
// Same as above, but be silent about it
class RetryWithoutWarning extends Error {}

/**
 * This is a workaround to re-try when the returned file cache is `undefined`.
 * Retrying after a while may return a valid file cache.
 * Reported in https://github.com/obsidian-tasks-group/obsidian-tasks/issues/87
 */
const tryRepetitive = async ({
    originalTask,
    newTasks,
    vault,
    metadataCache,
    workspace,
    previousTries,
    strict,
}: {
    strict: boolean;
    originalTask: ListItem;
    newTasks: ListItem[];
    vault: Vault;
    metadataCache: MetadataCache;
    workspace: Workspace;
    previousTries: number;
}): Promise<void> => {
    const logger = getFileLogger();
    logger.debug(`tryRepetitive after ${previousTries} previous tries`);
    const retry = async () => {
        if (previousTries >= 4) {
            const message = 'Tasks: Could not identify a unique, unchanged task. Refresh the note and try again.';
            if (strict) throw new Error(message);
            errorAndNotice(message);
            return;
        }

        // Do not resolve the caller's promise while a deferred write is still pending.
        await new Promise<void>((resolve) => window.setTimeout(resolve, [10, 30, 75, 150][previousTries]));
        return tryRepetitive({
            originalTask,
            newTasks,
            vault,
            metadataCache,
            workspace,
            strict,
            previousTries: previousTries + 1,
        });
    };

    try {
        const [file] = getFileAndListItemsCache(originalTask, vault);
        await vault.process(file, (fileContent) => {
            const [latestFile, listItemsCache] = getFileAndListItemsCache(originalTask, vault);
            if (file !== latestFile || vault.getFileByPath(file.path) !== file) throw new Error('Source replaced');
            const fileLines = splitMarkdownLines(fileContent);
            const taskLineNumber = findTaskLineNumber(
                originalTask,
                fileLines.map(({ text }) => text),
                listItemsCache,
            );
            const originalLine = fileLines[taskLineNumber];
            const lineEnding = originalLine.ending || getPreferredLineEnding(fileLines);
            const replacementLines = newTasks.map((task: ListItem, index: number) => ({
                text: task.toFileLineString(),
                ending: index < newTasks.length - 1 ? lineEnding : originalLine.ending,
            }));
            const updatedFileLines = [
                ...fileLines.slice(0, taskLineNumber),
                ...replacementLines,
                ...fileLines.slice(taskLineNumber + 1), // Only supports single-line tasks.
            ];

            return updatedFileLines.map(({ text, ending }) => `${text}${ending}`).join('');
        });
    } catch (e) {
        if (e instanceof WarningWorthRetrying) {
            if (!strict && previousTries === 0 && e.message) warnAndNotice(e.message);
            await retry();
            return;
        } else if (e instanceof RetryWithoutWarning) {
            await retry();
            return;
        } else if (strict) {
            throw e;
        } else if (e instanceof Error) {
            errorAndNotice(e.message);
        }
    }
};

/*
 * This method returns the line on which `task` is defined, together with the file it is defined in, and the
 * lines of that file, possibly for the purpose of updating the task in the file or jumping to it.
 * It may throw a WarningWorthRetrying exception in several cases that justify a retry (should be handled by the caller)
 * or an Error exception in case of an unrecoverable error.
 */
async function getTaskAndFileLines(task: ListItem, vault: Vault): Promise<[number, TFile, string[]]> {
    const [file, listItemsCache] = getFileAndListItemsCache(task, vault);
    const fileContent = await vault.read(file);
    const fileLines = splitMarkdownLines(fileContent).map(({ text }) => text);
    const taskLineNumber = findTaskLineNumber(task, fileLines, listItemsCache);
    return [taskLineNumber, file, fileLines];
}

function getFileAndListItemsCache(task: ListItem, vault: Vault): [TFile, ListItemCache[]] {
    if (metadataCache === undefined) throw new WarningWorthRetrying();
    // Validate our inputs.
    // For permanent failures, return nothing.
    // For failures that might be fixed if we wait for a little while, return retry().
    const file = task.file.tFile || vault.getFileByPath(task.path);
    if (!file) {
        throw new WarningWorthRetrying(`Tasks: No file found for task ${task.description}. Retrying ...`);
    }

    if (!supportedFileExtensions.includes(file.extension)) {
        throw new Error(`Tasks: Does not support files with the ${file.extension} file extension.`);
    }

    const fileCache = metadataCache.getFileCache(file);
    if (fileCache == undefined || fileCache === null) {
        throw new WarningWorthRetrying(`Tasks: No file cache found for file ${file.path}. Retrying ...`);
    }

    const listItemsCache = fileCache.listItems;
    if (listItemsCache === undefined || listItemsCache.length === 0) {
        throw new WarningWorthRetrying(`Tasks: No list items found in file cache of ${file.path}. Retrying ...`);
    }

    return [file, listItemsCache];
}

function findTaskLineNumber(task: ListItem, fileLines: string[], listItemsCache: ListItemCache[]): number {
    const taskForLineMatching = {
        originalMarkdown: task.originalMarkdown.replace(/\r$/, ''),
        taskLocation: task.taskLocation,
    } as Task;
    const taskLineNumber = findLineNumberOfTaskToToggle(taskForLineMatching, fileLines, listItemsCache, debugLog);

    if (taskLineNumber === undefined) {
        const logDataForMocking = false;
        if (logDataForMocking) {
            // There was an error finding the correct line to toggle,
            // so write out to the console a representation of the data needed to reconstruct the above
            // findLineNumberOfTaskToToggle() call, so that the content can be saved
            // to a JSON file and then re-used in a 'unit' test.
            saveMockDataForTesting(task, fileLines, listItemsCache);
        }
        throw new RetryWithoutWarning();
    }
    return taskLineNumber;
}

interface MarkdownLine {
    text: string;
    ending: string;
}

function splitMarkdownLines(content: string): MarkdownLine[] {
    const lines: MarkdownLine[] = [];
    const lineEnding = /\r\n|\n|\r/g;
    let start = 0;
    let match: RegExpExecArray | null;

    while ((match = lineEnding.exec(content)) !== null) {
        lines.push({ text: content.slice(start, match.index), ending: match[0] });
        start = lineEnding.lastIndex;
    }

    // Keep the final unterminated line, and the empty line after a trailing newline.
    lines.push({ text: content.slice(start), ending: '' });
    return lines;
}

function getPreferredLineEnding(lines: MarkdownLine[]): string {
    return lines.find(({ ending }) => ending !== '')?.ending ?? '\n';
}

// A simpler version of the method above, which doesn't return the lines of the file, and handles exceptions
// internally rather than throw them to the outside
export async function getTaskLineAndFile(task: Task, vault: Vault): Promise<[number, TFile] | undefined> {
    try {
        const [taskLineNumber, file, _] = await getTaskAndFileLines(task, vault);
        return [taskLineNumber, file];
    } catch (e) {
        if (e instanceof WarningWorthRetrying) {
            if (e.message) warnAndNotice(e.message);
        } else if (e instanceof Error) {
            errorAndNotice(e.message);
        }
    }
    return undefined;
}

/** Locate a source row for embedded query navigation only when its text is unique. */
export async function getUnambiguousTaskSourceLine(
    task: Task,
    vault: Vault,
    source: TFile,
): Promise<number | undefined> {
    const listItems = metadataCache?.getFileCache(source)?.listItems;
    if (!listItems?.length) return undefined;

    const content = await vault.read(source);
    const lines = splitMarkdownLines(content).map(({ text }) => text);
    const matches = exactIndexedTaskLines(task.originalMarkdown.replace(/\r$/, ''), lines, listItems);
    return matches.length === 1 ? matches[0] : undefined;
}

function exactIndexedTaskLines(
    markdown: string,
    fileLines: string[],
    listItemsCache: ListItemCache[] | MockListItemCache[],
): number[] {
    const candidates = editableMarkdownLines(fileLines, markdown);
    // A stale index may contain only one of two exact copies. Refuse both, including
    // a duplicate that landed on the original line. Never promote a fenced example.
    if (candidates.length !== 1) return candidates;
    return listItemsCache.some((item) => item.task !== undefined && item.position.start.line === candidates[0])
        ? candidates
        : [];
}

/**
 * Try to find the line number of the originalTask
 * @param originalTask - the {@link Task} line that the user clicked on
 * @param fileLines - the lines read from the file.
 * @param listItemsCache
 * @param errorLoggingFunction - a function of type {@link ErrorLoggingFunction} - which will be called if the found
 *                               line differs from the original markdown in {@link originalTask}.
 *                               This parameter is provided to allow tests to be written for this code
 *                               that do not display a popup warning, but instead capture the error message.
 */
export function findLineNumberOfTaskToToggle(
    originalTask: Task | MockTask,
    fileLines: string[],
    listItemsCache: ListItemCache[] | MockListItemCache[],
    errorLoggingFunction: ErrorLoggingFunction,
): number | undefined {
    const markdown = originalTask.originalMarkdown.replace(/\r$/, '');
    // A previewed batch can have no cache. Only its unique original position is eligible.
    const matches = listItemsCache.length
        ? exactIndexedTaskLines(markdown, fileLines, listItemsCache)
        : editableMarkdownLines(fileLines, markdown);
    if (matches.length === 1 && (listItemsCache.length || matches[0] === originalTask.taskLocation.lineNumber)) {
        return matches[0];
    }
    errorLoggingFunction('Tasks: No unique unchanged task in ' + originalTask.taskLocation.path + '.');
    return undefined;
}

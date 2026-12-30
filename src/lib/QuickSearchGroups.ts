import type { Task } from '../Task/Task';
import type { QuickSearchTaskResult } from './QuickSearchTasks';

// Keep the full line, including case, whitespace, tags and block IDs. Also
// compare the parsed values: identical Markdown can inherit different dates.
function exactMatchKey({ task, outsideWorkingScope }: QuickSearchTaskResult) {
    if (!task.originalMarkdown || !task.path || task.taskLocation.sourceLineNumber < 0) return;
    const dates = [
        task.createdDate,
        task.startDate,
        task.scheduledDate,
        task.dueDate,
        task.doneDate,
        task.cancelledDate,
    ];
    return JSON.stringify([
        outsideWorkingScope,
        task.originalMarkdown,
        task.description,
        task.status.configuration,
        task.priority,
        task.tags,
        task.id,
        task.blockLink,
        task.dependsOn,
        task.onCompletion,
        task.recurrenceRule,
        task.scheduledDateIsInferred,
        dates.map((date) => (date ? String(date.valueOf()) : null)),
    ]);
}

/** Group only the searcher's filtered, ordered output. Every source keeps its original Task object. */
export function groupQuickSearchResults(results: readonly QuickSearchTaskResult[]) {
    const first = new Map<string, Task>();
    const rows: Task[] = [];
    const groups = new Map<Task, Task[]>();
    for (const result of results) {
        const key = exactMatchKey(result);
        const head = key === undefined ? undefined : first.get(key);
        if (!head) {
            rows.push(result.task);
            if (key !== undefined) first.set(key, result.task);
            continue;
        }
        const sources = groups.get(head) ?? [head];
        sources.push(result.task);
        groups.set(head, sources);
    }
    return { rows, groups };
}

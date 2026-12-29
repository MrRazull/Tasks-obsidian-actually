import { getSettings } from '../Config/Settings';
import { errorMessageForException } from '../lib/ExceptionTools';
import type { Task } from '../Task/Task';
import type { Query } from './Query';
import { SearchInfo } from './SearchInfo';
import { Sort } from './Sort/Sort';
import type { Statement } from './Statement';

interface Sample {
    count: number;
    total: number;
    examples: Task[];
}

const exampleCount = 3;

export function fullSample(query: Query, tasks: Task[], exampleKey?: (task: Task) => string): Sample {
    const result = query.applyQueryToTasks(tasks);
    if (result.searchErrorMessage) throw new Error(result.searchErrorMessage);
    const examples: Task[] = [];
    const seen = new Set<Task | string>();
    for (const group of result.groups) {
        for (const task of group.tasks) {
            // Choose representatives only after grouping, sorting and all limits.
            const key = exampleKey ? exampleKey(task) : task;
            if (seen.has(key)) continue;
            seen.add(key);
            examples.push(task);
            if (examples.length === exampleCount) break;
        }
        if (examples.length === exampleCount) break;
    }
    return { count: result.totalTasksCount, total: result.totalTasksCountBeforeLimit, examples };
}

// The full renderer applies the limit before deduplicating examples. Keep the
// rank of each first occurrence even when the input repeats a task reference.
interface Example {
    task: Task;
    rank: number;
    copies: number;
}

function consider(top: Example[], task: Task, limit: number, compare?: (a: Task, b: Task) => number): void {
    if (!limit) return;
    if (top.length === limit && (!compare || compare(task, top[limit - 1].task) >= 0)) return;

    let index = 0;
    let rank = 1;
    let duplicate = false;
    for (const entry of top) {
        // Strict comparison keeps ties in the input order, including in debug mode.
        if (compare && compare(task, entry.task) < 0) {
            entry.rank++;
        } else {
            index++;
            rank += entry.copies;
            if (entry.task === task) {
                entry.copies++;
                duplicate = true;
            }
        }
    }
    if (!duplicate) {
        top.splice(index, 0, { task, rank, copies: 1 });
        if (top.length > limit) top.pop();
    }
}

/** Sample an already parsed query. Callers must decide whether to run user code before parsing. */
export function sampleQuery(query: Query, tasks: Task[]): Sample {
    if (query.error) throw new Error(query.error);
    if (
        tasks.length < 500 ||
        query.viewLayoutOptions.viewMode !== 'list' ||
        query.grouping.length ||
        query.taskGroupLimit !== undefined ||
        query.sorting.some((sorter) => sorter.property === 'function') ||
        query.filters.some((filter) => /\bfunction\b/i.test(filter.instruction))
    ) {
        return fullSample(query, tasks);
    }

    const info = new SearchInfo(query.tasksFile, tasks);
    const limit = query.limit ?? tasks.length;
    const capacity = Math.min(exampleCount, limit);
    const top: Example[] = [];
    const filters = query.filters;
    let total = 0;
    let statement: Statement | undefined;
    try {
        const compare = getSettings().debugSettings.ignoreSortInstructions
            ? undefined
            : Sort.comparator(query.sorting, info);
        nextTask: for (const task of tasks) {
            for (const filter of filters) {
                statement = filter.statement;
                if (!filter.filterFunction(task, info)) continue nextTask;
            }
            statement = undefined;
            total++;
            consider(top, task, capacity, compare);
        }
    } catch (error) {
        // Report the same instruction as Query.applyQueryToTasks, without retrying any filters.
        const message = errorMessageForException('Search failed', error);
        if (!statement) throw new Error(message);
        throw new Error(
            statement.allLinesIdentical()
                ? message + '\nProblem line: "' + statement.rawInstruction + '"'
                : message + '\nProblem statement:\n' + statement.explainStatement('    ') + '\n',
        );
    }
    return {
        count: Math.min(total, limit),
        total,
        examples: top.filter((entry) => entry.rank <= limit).map((entry) => entry.task),
    };
}

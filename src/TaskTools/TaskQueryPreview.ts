import type { Task } from '../Task/Task';
import type { OptionalTasksFile } from '../Scripting/TasksFile';
import type { Query } from '../Query/Query';
import { getQueryForQueryRenderer } from '../Query/QueryRendererHelper';
import { GlobalQuery } from '../Config/GlobalQuery';
import { SearchInfo } from '../Query/SearchInfo';

export interface QueryPreviewChange {
    task: Task;
    reason: QueryPreviewReason;
}

export type QueryPreviewReason =
    { type: 'filter'; instruction: string } | { type: 'limit' } | { type: 'error'; message: string };

export interface QueryPreviewMembership {
    task: Task;
    inCurrent: boolean;
    inProposed: boolean;
    currentReason?: QueryPreviewReason;
    proposedReason?: QueryPreviewReason;
}

export interface TaskQueryPreview {
    currentSource: string;
    proposedSource: string;
    tasksFile?: OptionalTasksFile;
    current: Query;
    proposed: Query;
    currentTasks: Task[];
    proposedTasks: Task[];
    added: QueryPreviewChange[];
    excluded: QueryPreviewChange[];
    currentError?: string;
    proposedError?: string;
    error?: string;
}

interface QueryEvaluation {
    query: Query;
    tasks: Task[];
    taskSet: Set<Task>;
    error?: string;
}

/** Compares the effective query results, including Global Query and Query File Defaults. */
export function previewTaskQueryChanges(
    tasks: Task[],
    currentSource: string,
    proposedSource: string,
    tasksFile?: OptionalTasksFile,
): TaskQueryPreview {
    const current = evaluateQuery(tasks, currentSource, tasksFile);
    const proposed = evaluateQuery(tasks, proposedSource, tasksFile);
    if (current.error || proposed.error) {
        return {
            currentSource,
            proposedSource,
            tasksFile,
            current: current.query,
            proposed: proposed.query,
            currentTasks: current.tasks,
            proposedTasks: proposed.tasks,
            added: [],
            excluded: [],
            currentError: current.error,
            proposedError: proposed.error,
            error: [current.error, proposed.error].filter(Boolean).join('\n'),
        };
    }

    const added = proposed.tasks
        .filter((task) => !current.taskSet.has(task))
        .map((task) => ({
            task,
            reason: explainWhyNotDisplayed(current, task, tasks),
        }));
    const excluded = current.tasks
        .filter((task) => !proposed.taskSet.has(task))
        .map((task) => ({
            task,
            reason: explainWhyNotDisplayed(proposed, task, tasks),
        }));

    return {
        currentSource,
        proposedSource,
        tasksFile,
        current: current.query,
        proposed: proposed.query,
        currentTasks: current.tasks,
        proposedTasks: proposed.tasks,
        added,
        excluded,
        currentError: current.error,
        proposedError: proposed.error,
    };
}

/** Explains how a pinned task appears in the current and proposed result sets. */
export function previewTaskMembership(preview: TaskQueryPreview, task: Task, allTasks: Task[]): QueryPreviewMembership {
    const currentEvaluation: QueryEvaluation = {
        query: preview.current,
        tasks: preview.currentTasks,
        taskSet: new Set(preview.currentTasks),
        error: preview.currentError,
    };
    const proposedEvaluation: QueryEvaluation = {
        query: preview.proposed,
        tasks: preview.proposedTasks,
        taskSet: new Set(preview.proposedTasks),
        error: preview.proposedError,
    };
    const inCurrent = currentEvaluation.taskSet.has(task);
    const inProposed = proposedEvaluation.taskSet.has(task);
    return {
        task,
        inCurrent,
        inProposed,
        currentReason: inCurrent ? undefined : explainWhyNotDisplayed(currentEvaluation, task, allTasks),
        proposedReason: inProposed ? undefined : explainWhyNotDisplayed(proposedEvaluation, task, allTasks),
    };
}

function evaluateQuery(tasks: Task[], source: string, tasksFile?: OptionalTasksFile): QueryEvaluation {
    const query = getQueryForQueryRenderer(source, GlobalQuery.getInstance(), tasksFile);
    const result = query.applyQueryToTasks([...tasks]);
    const results = result.groups.flatMap((group) => group.tasks);
    return {
        query,
        tasks: results,
        taskSet: new Set(results),
        error: query.error ?? result.searchErrorMessage,
    };
}

function explainWhyNotDisplayed(evaluation: QueryEvaluation, task: Task, allTasks: Task[]): QueryPreviewReason {
    if (evaluation.error) {
        return { type: 'error', message: evaluation.error };
    }

    const searchInfo = new SearchInfo(evaluation.query.tasksFile, allTasks);
    for (const filter of evaluation.query.filters) {
        try {
            if (!filter.filterFunction(task, searchInfo)) {
                return { type: 'filter', instruction: filter.instruction };
            }
        } catch {
            return { type: 'filter', instruction: filter.instruction };
        }
    }

    return { type: 'limit' };
}

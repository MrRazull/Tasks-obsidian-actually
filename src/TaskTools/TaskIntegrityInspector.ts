import { Task } from '../Task/Task';
import { StatusType } from '../Statuses/StatusConfiguration';
import { generateUniqueId } from '../Task/TaskDependency';

export type TaskIntegrityIssueType =
    'duplicate-id' | 'missing-dependency' | 'date-order' | 'status-date' | 'dependency-cycle';

export interface TaskIntegrityIssue {
    id: string;
    type: TaskIntegrityIssueType;
    task: Task;
    relatedTasks: Task[];
    details: string;
    missingIds?: string[];
}

/** Finds date/status conflicts, duplicate IDs, missing dependency IDs, and dependency cycles. */
export function inspectTaskIntegrity(tasks: Task[]): TaskIntegrityIssue[] {
    const issues: TaskIntegrityIssue[] = [];
    const tasksById = new Map<string, Task[]>();
    for (const task of tasks) {
        if (!task.id) {
            continue;
        }
        const sameId = tasksById.get(task.id) ?? [];
        sameId.push(task);
        tasksById.set(task.id, sameId);
    }

    for (const [id, sameIdTasks] of tasksById) {
        const stableOrder = [...sameIdTasks].sort(
            (first, second) =>
                first.path.localeCompare(second.path, undefined, { numeric: true }) ||
                first.taskLocation.lineNumber - second.taskLocation.lineNumber,
        );
        for (const duplicate of stableOrder.slice(1)) {
            issues.push({
                id: issueId('duplicate-id', duplicate, id),
                type: 'duplicate-id',
                task: duplicate,
                relatedTasks: stableOrder.filter((task) => task !== duplicate),
                details: id,
            });
        }
    }

    for (const task of tasks) {
        const missingIds = task.dependsOn.filter((id) => !tasksById.has(id));
        if (missingIds.length > 0) {
            issues.push({
                id: issueId('missing-dependency', task, missingIds.join(',')),
                type: 'missing-dependency',
                task,
                relatedTasks: [],
                details: missingIds.join(', '),
                missingIds,
            });
        }

        if (task.startDate && task.scheduledDate && task.scheduledDate.isBefore(task.startDate, 'day')) {
            issues.push({
                id: issueId('date-order', task, 'scheduled-before-start'),
                type: 'date-order',
                task,
                relatedTasks: [],
                details: 'scheduled before start',
            });
        }
        if (task.startDate && task.dueDate && task.dueDate.isBefore(task.startDate, 'day')) {
            issues.push({
                id: issueId('date-order', task, 'due-before-start'),
                type: 'date-order',
                task,
                relatedTasks: [],
                details: 'due before start',
            });
        }
        if (task.scheduledDate && task.dueDate && task.dueDate.isBefore(task.scheduledDate, 'day')) {
            issues.push({
                id: issueId('date-order', task, 'due-before-scheduled'),
                type: 'date-order',
                task,
                relatedTasks: [],
                details: 'due before scheduled',
            });
        }

        const hasDoneDate = task.doneDate !== null;
        const hasCancelledDate = task.cancelledDate !== null;
        const inconsistentClosedDate =
            (task.status.type === StatusType.DONE && hasCancelledDate) ||
            (task.status.type === StatusType.CANCELLED && hasDoneDate) ||
            (task.status.type !== StatusType.DONE &&
                task.status.type !== StatusType.CANCELLED &&
                (hasDoneDate || hasCancelledDate));
        if (inconsistentClosedDate) {
            issues.push({
                id: issueId('status-date', task, task.status.symbol),
                type: 'status-date',
                task,
                relatedTasks: [],
                details: task.status.name,
            });
        }
    }

    issues.push(...findDependencyCycles(tasks, tasksById));
    return issues;
}

/** Apply an unambiguous structural fix to the supplied task copy. */
export function taskWithSuggestedFix(
    task: Task,
    issue: TaskIntegrityIssue,
    allTasks: Task[],
    reservedIds: string[],
): Task | undefined {
    if (!sameSourceTask(issue.task, task)) {
        return undefined;
    }
    if (issue.type === 'duplicate-id') {
        const id = generateUniqueId([...allTasks.map((candidate) => candidate.id), ...reservedIds]);
        reservedIds.push(id);
        return new Task({ ...task, id });
    }
    if (issue.type === 'missing-dependency') {
        const existingIds = new Set(allTasks.map((candidate) => candidate.id).filter(Boolean));
        return new Task({
            ...task,
            dependsOn: task.dependsOn.filter((id) => existingIds.has(id)),
        });
    }
    return undefined;
}

function findDependencyCycles(tasks: Task[], tasksById: Map<string, Task[]>): TaskIntegrityIssue[] {
    const uniqueTaskById = new Map<string, Task>();
    for (const [id, sameIdTasks] of tasksById) {
        if (sameIdTasks.length === 1) {
            uniqueTaskById.set(id, sameIdTasks[0]);
        }
    }

    const states = new Map<Task, 'visiting' | 'visited'>();
    const path: Task[] = [];
    const cycles = new Map<string, Task[]>();
    const visit = (task: Task) => {
        const state = states.get(task);
        if (state === 'visited') {
            return;
        }
        if (state === 'visiting') {
            const cycleStart = path.indexOf(task);
            const cycle = path.slice(cycleStart);
            const key = cycle
                .map((member) => member.id)
                .sort()
                .join('|');
            cycles.set(key, cycle);
            return;
        }

        states.set(task, 'visiting');
        path.push(task);
        for (const dependencyId of task.dependsOn) {
            const dependency = uniqueTaskById.get(dependencyId);
            if (dependency) {
                visit(dependency);
            }
        }
        path.pop();
        states.set(task, 'visited');
    };

    for (const task of tasks) {
        if (task.id && uniqueTaskById.get(task.id) === task) {
            visit(task);
        }
    }

    return [...cycles.entries()].map(([key, cycle]) => ({
        id: issueId('dependency-cycle', cycle[0], key),
        type: 'dependency-cycle',
        task: cycle[0],
        relatedTasks: cycle.slice(1),
        details: [...cycle.map((task) => task.id), cycle[0].id].join(' → '),
    }));
}

function issueId(type: TaskIntegrityIssueType, task: Task, detail: string): string {
    return `${type}:${task.path}:${task.taskLocation.lineNumber}:${detail}`;
}

function sameSourceTask(first: Task, second: Task): boolean {
    return (
        first.path === second.path &&
        first.taskLocation.lineNumber === second.taskLocation.lineNumber &&
        first.originalMarkdown === second.originalMarkdown
    );
}

import { type App, TFile } from 'obsidian';
import type { Moment } from 'moment';
import { Query } from '../Query/Query';
import { TasksFile } from '../Scripting/TasksFile';
import { Occurrence } from '../Task/Occurrence';
import { Recurrence } from '../Task/Recurrence';
import { Task } from '../Task/Task';

export type ReviewScope =
    | { kind: 'folder'; value: string }
    | { kind: 'tag'; value: string }
    | { kind: 'query'; value: string; path: string; label: string };

export interface PeriodicReview {
    id: string;
    name: string;
    scope: ReviewScope;
    interval: string;
    nextDate: string;
    lastCompletedDate: string | null;
}

export interface PlanningState {
    version: 1;
    reviews: PeriodicReview[];
}

export interface ExistingTaskQuery {
    id: string;
    label: string;
    path: string;
    source: string;
}

export interface TodayOverview {
    due: Task[];
    scheduled: Task[];
    dependencyFollowUp: Task[];
}

export interface WaitingTask {
    task: Task;
    chains: Task[][];
    missingDependencyIds: string[];
}

export interface ReplanPreviewItem {
    task: Task;
    currentDate: string;
    newDate: string;
    dueConflict: boolean;
}

export interface RecurrencePrediction {
    task: Task;
    nextOccurrence: Occurrence | null;
    afterCompletion: Occurrence | null;
}

const ISO_DATE_FORMAT = 'YYYY-MM-DD';

export function createEmptyPlanningState(): PlanningState {
    return { version: 1, reviews: [] };
}

export function isIsoDate(value: unknown): value is string {
    return typeof value === 'string' && window.moment(value, ISO_DATE_FORMAT, true).isValid();
}

export function parseTaskQueries(markdown: string, path: string): ExistingTaskQuery[] {
    const queries: ExistingTaskQuery[] = [];
    const fence = /^\s*```tasks\s*\r?\n([\s\S]*?)^\s*```\s*$/gim;
    let match: RegExpExecArray | null;
    let index = 0;
    while ((match = fence.exec(markdown)) !== null) {
        const source = match[1].replace(/\r/g, '').trim();
        if (source.length === 0) continue;
        index += 1;
        const label = `${path} · Tasks query ${index}`;
        queries.push({
            id: `${path}#${index}`,
            label,
            path,
            source,
        });
    }
    return queries;
}

export async function findExistingTaskQueries(app: App): Promise<ExistingTaskQuery[]> {
    const files = app.vault.getMarkdownFiles();
    const queries: ExistingTaskQuery[] = [];
    for (const file of files) {
        const markdown = await app.vault.cachedRead(file);
        queries.push(...parseTaskQueries(markdown, file.path));
    }
    return queries;
}

export function getTodayOverview(tasks: Task[], today = window.moment()): TodayOverview {
    const openTasks = tasks.filter((task) => !task.isDone);
    const due = openTasks.filter((task) => task.dueDate?.isSameOrBefore(today, 'day') ?? false);
    const dueSet = new Set(due);
    const scheduled = openTasks.filter(
        (task) => !dueSet.has(task) && (task.scheduledDate?.isSameOrBefore(today, 'day') ?? false),
    );
    const dueOrScheduled = new Set([...due, ...scheduled]);
    const dependencyFollowUp = getReadyAfterDependencies(tasks).filter((task) => !dueOrScheduled.has(task));
    return { due, scheduled, dependencyFollowUp };
}

export function getReadyAfterDependencies(tasks: Task[]): Task[] {
    const openTasks = tasks.filter((task) => !task.isDone && task.dependsOn.length > 0);
    return openTasks.filter((task) => {
        const dependencies = task.dependsOn.map((id) => tasks.filter((candidate) => candidate.id === id));
        return dependencies.every((matches) => matches.length > 0 && matches.every((dependency) => dependency.isDone));
    });
}

export function getWaitingQueue(tasks: Task[]): WaitingTask[] {
    return tasks
        .filter((task) => !task.isDone && task.dependsOn.length > 0)
        .map((task) => {
            const missingDependencyIds = task.dependsOn.filter((id) => !tasks.some((candidate) => candidate.id === id));
            return {
                task,
                chains: collectOpenDependencyChains(task, tasks, new Set([task])),
                missingDependencyIds,
            };
        })
        .filter((item) => item.chains.length > 0 || item.missingDependencyIds.length > 0);
}

function collectOpenDependencyChains(task: Task, tasks: Task[], visited: Set<Task>): Task[][] {
    const chains: Task[][] = [];
    for (const dependencyId of task.dependsOn) {
        const blockers = tasks.filter((candidate) => candidate.id === dependencyId && !candidate.isDone);
        for (const blocker of blockers) {
            if (visited.has(blocker)) {
                chains.push([blocker]);
                continue;
            }
            const nextVisited = new Set(visited);
            nextVisited.add(blocker);
            const childChains = collectOpenDependencyChains(blocker, tasks, nextVisited);
            if (childChains.length === 0) {
                chains.push([blocker]);
            } else {
                for (const childChain of childChains) chains.push([blocker, ...childChain]);
            }
        }
    }
    return chains;
}

export function getReplanCandidates(tasks: Task[]): Task[] {
    return tasks.filter((task) => !task.isDone && task.scheduledDate !== null);
}

export function taskPlanningKey(task: Task): string {
    return `${task.path}\u0000${task.lineNumber}\u0000${task.originalMarkdown}`;
}

export function buildReplanPreview(selectedTasks: Task[], targetDate: string): ReplanPreviewItem[] {
    if (!isIsoDate(targetDate)) return [];
    const target = window.moment(targetDate, ISO_DATE_FORMAT, true);
    return selectedTasks
        .filter((task) => !task.isDone && task.scheduledDate !== null)
        .map((task) => ({
            task,
            currentDate: task.scheduledDate!.format(ISO_DATE_FORMAT),
            newDate: targetDate,
            dueConflict: task.dueDate?.isBefore(target, 'day') ?? false,
        }));
}

export function taskLineWithScheduledDate(task: Task, date: string): string | null {
    if (!isIsoDate(date) || task.isDone) return null;
    const scheduledDate = window.moment(date, ISO_DATE_FORMAT, true);
    if (!scheduledDate.isValid()) return null;
    return new Task({
        ...task,
        scheduledDate,
        scheduledDateIsInferred: false,
    }).toFileLineString();
}

export function taskLineForRecurrenceOccurrence(task: Task, occurrence: Occurrence | null): string | null {
    if (!task.recurrence || task.isDone || !occurrence || occurrence.referenceDate === null) return null;
    return new Task({
        ...task,
        ...occurrence,
        scheduledDateIsInferred: false,
    }).toFileLineString();
}

export function getRecurrencePredictions(tasks: Task[], today = window.moment()): RecurrencePrediction[] {
    return tasks
        .filter((task) => task.isRecurring && !task.isDone)
        .map((task) => {
            const isCompletionBased = /\swhen done$/i.test(task.recurrenceRule);
            return {
                task,
                nextOccurrence: isCompletionBased ? null : (task.recurrence?.next() ?? null),
                afterCompletion: isCompletionBased ? (task.recurrence?.next(today) ?? null) : null,
            };
        });
}

export function createReview({
    name,
    scope,
    interval,
    firstDate,
    id = createReviewId(),
}: {
    name: string;
    scope: ReviewScope;
    interval: string;
    firstDate: string;
    id?: string;
}): PeriodicReview | null {
    const normalizedInterval = interval.trim().replace(/\s+when done$/i, '');
    if (name.trim().length === 0 || normalizedInterval.length === 0 || !isIsoDate(firstDate)) return null;
    const recurrence = Recurrence.fromText({
        recurrenceRuleText: `${normalizedInterval} when done`,
        occurrence: new Occurrence({ dueDate: window.moment(firstDate, ISO_DATE_FORMAT, true) }),
    });
    if (recurrence === null) return null;
    return {
        id,
        name: name.trim(),
        scope: normalizeReviewScope(scope),
        interval: normalizedInterval,
        nextDate: firstDate,
        lastCompletedDate: null,
    };
}

export function completeReview(review: PeriodicReview, completedAt = window.moment()): PeriodicReview {
    const completionDate = completedAt.clone().startOf('day');
    const recurrence = Recurrence.fromText({
        recurrenceRuleText: `${review.interval} when done`,
        occurrence: new Occurrence({ dueDate: window.moment(review.nextDate, ISO_DATE_FORMAT, true) }),
    });
    const nextOccurrence = recurrence?.next(completionDate) ?? null;
    const nextDate = nextOccurrence?.dueDate ?? nextOccurrence?.scheduledDate ?? nextOccurrence?.startDate ?? null;
    return {
        ...review,
        nextDate: nextDate?.format(ISO_DATE_FORMAT) ?? review.nextDate,
        lastCompletedDate: completionDate.format(ISO_DATE_FORMAT),
    };
}

export function matchesReviewScope(
    review: PeriodicReview,
    tasks: Task[],
    app?: App,
): { tasks: Task[]; error?: string } {
    const { scope } = review;
    if (scope.kind === 'folder') {
        const folder = normalizeFolderPath(scope.value);
        return {
            tasks: tasks.filter((task) => {
                const taskFolder = task.path.includes('/') ? task.path.slice(0, task.path.lastIndexOf('/')) : '';
                return folder === '' ? taskFolder === '' : taskFolder === folder || taskFolder.startsWith(`${folder}/`);
            }),
        };
    }
    if (scope.kind === 'tag') {
        const tag = normalizeTag(scope.value);
        return { tasks: tasks.filter((task) => task.tags.includes(tag)) };
    }
    const query = new Query(scope.value, tasksFileForQuery(app, scope.path));
    const result = query.applyQueryToTasks(tasks);
    if (result.searchErrorMessage) return { tasks: [], error: result.searchErrorMessage };
    return { tasks: [...new Set(result.taskGroups.groups.flatMap((group) => group.tasks))] };
}

function tasksFileForQuery(app: App | undefined, path: string) {
    if (!app) return undefined;
    const file = app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
        return new TasksFile(path, app.metadataCache.getFileCache(file) ?? {}, file);
    }
    return new TasksFile(path);
}

function normalizeReviewScope(scope: ReviewScope): ReviewScope {
    if (scope.kind === 'folder') return { ...scope, value: normalizeFolderPath(scope.value) };
    if (scope.kind === 'tag') return { ...scope, value: normalizeTag(scope.value) };
    return { ...scope, value: scope.value.trim(), path: scope.path.trim(), label: scope.label.trim() };
}

function normalizeFolderPath(path: string): string {
    return path
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '');
}

function normalizeTag(tag: string): string {
    const trimmed = tag.trim();
    return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

function createReviewId(): string {
    return `review-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function momentDateString(value: Moment | null): string {
    return value?.format(ISO_DATE_FORMAT) ?? '';
}

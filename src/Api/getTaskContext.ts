import type { App } from 'obsidian';
import { getUnambiguousTaskSourceLine } from '../Obsidian/File';
import type { Task } from '../Task/Task';
import type { LinkedTask, TaskContext } from './TasksApiV1';

/** Resolve only on demand. A board block ID and a Tasks dependency ID are different identifiers. */
export function getTaskContext(
    app: App,
    tasks: readonly Task[],
    path: string,
    line: string,
    blockId?: string,
): TaskContext | undefined {
    if (!path || !/^- \[[^\]\r\n]\] [^\r\n]+$/.test(line)) return;
    const matches = tasks.filter((candidate) => {
        if (candidate.path !== path) return false;
        const raw = candidate.originalMarkdown.trimEnd().replace(/^[+*] /, '- ');
        return raw === line.trimEnd() || (!!blockId && raw === `${line.trimEnd()} ^${blockId}`);
    });
    if (matches.length !== 1) return;
    const [task] = matches;
    const wanted = new Set(task.dependsOn);
    if (task.id) wanted.add(task.id);
    const byId = new Map<string, Task | null>();
    const following: Task[] = [];
    for (const candidate of tasks) {
        if (wanted.has(candidate.id)) {
            byId.set(candidate.id, byId.has(candidate.id) ? null : candidate);
        }
        if (candidate !== task && task.id && candidate.dependsOn.includes(task.id)) following.push(candidate);
    }
    const linked = (related: Task): LinkedTask => ({
        title: related.descriptionWithoutTags || related.description,
        path: related.path,
        status: related.status.name,
        async open() {
            try {
                const file = app.vault.getFileByPath(related.path);
                if (!file) return false;
                const lineNumber = await getUnambiguousTaskSourceLine(related, app.vault, file);
                if (lineNumber === undefined || app.vault.getFileByPath(related.path) !== file) return false;
                await app.workspace.getLeaf('tab').openFile(file, { eState: { line: lineNumber } });
                return true;
            } catch {
                return false;
            }
        },
    });
    const before: LinkedTask[] = [];
    const unresolved = new Set<string>();
    for (const id of new Set(task.dependsOn)) {
        const previous = byId.get(id);
        if (!previous || previous === task) unresolved.add(id);
        else before.push(linked(previous));
    }
    const ambiguous = !!task.id && byId.get(task.id) !== task;
    if (ambiguous) unresolved.add(task.id);
    return {
        before,
        after: ambiguous ? [] : following.map(linked),
        unresolved: [...unresolved],
        inferredSchedule: task.scheduledDateIsInferred ? task.scheduledDate?.format('YYYY-MM-DD') : undefined,
    };
}

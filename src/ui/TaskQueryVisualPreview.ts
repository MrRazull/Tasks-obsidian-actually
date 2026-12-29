import { GlobalFilter } from '../Config/GlobalFilter';
import { GlobalQuery } from '../Config/GlobalQuery';
import type { Explanation } from '../Query/Explain/Explanation';
import { Query } from '../Query/Query';
import { QueryFileDefaults } from '../Query/QueryFileDefaults';
import { fullSample, sampleQuery } from '../Query/QuerySample';
import { getQueryForQueryRenderer } from '../Query/QueryRendererHelper';
import { continueLines } from '../Query/Scanner';
import type { OptionalTasksFile } from '../Scripting/TasksFile';
import type { Task } from '../Task/Task';
import { isVisualInstruction } from './TaskQueryVisualModel';

export interface VisualContext {
    path: string | undefined;
    noteSource: string;
    globalSource: string;
    globalFilter: string;
    ignoresGlobal: boolean;
}

export type VisualQuerySample =
    | { mode: 'exact' | 'filter-only'; count: number; total: number; examples: Task[] }
    | { mode: 'unavailable' | 'deferred'; reason: string };

export function exampleTitle(task: Task): string {
    return task.descriptionWithoutTags || task.description || 'Без названия';
}

const complexSampleThreshold = 500;
const dependencyInstruction =
    /^(?:has depends on|no depends on|is blocking|is not blocking|is blocked|is not blocked)$/i;
const safeQueryControls = new Set(['ignore global query', 'explain', 'short mode', 'full mode', 'view list']);
const safeDisplayOptions = new Set([
    'backlink',
    'cancelled date',
    'created date',
    'depends on',
    'done date',
    'due date',
    'edit button',
    'group count',
    'id',
    'nested backlink',
    'on completion',
    'postpone button',
    'priority',
    'recurrence rule',
    'scheduled date',
    'start date',
    'tags',
    'task count',
    'toolbar',
    'tree',
    'urgency',
]);

function normalizedInstruction(instruction: string): string {
    return instruction.trim().toLowerCase();
}

function isStandaloneIgnoreInstruction(raw: string, instruction: string): boolean {
    // `continueLines` preserves the raw newline in this field when the instruction
    // was continued. A trailing CR is just the line ending of a CRLF source.
    const rawWithoutLineEnding = raw.replace(/\r$/, '');
    return !/[\r\n]/.test(rawWithoutLineEnding) && normalizedInstruction(instruction) === 'ignore global query';
}

function ignoresGlobalQuery(noteSource: string, source: string): boolean {
    return continueLines(noteSource + '\n' + source).some((statement) =>
        isStandaloneIgnoreInstruction(statement.rawInstruction, statement.anyContinuationLinesRemoved),
    );
}

/** Return the query context that the eventual Tasks block will inherit. */
export function visualContext(source: string, file?: OptionalTasksFile): VisualContext {
    const noteSource = new QueryFileDefaults().source(file);
    return {
        path: file?.path,
        noteSource,
        globalSource: GlobalQuery.getInstance().get(),
        globalFilter: GlobalFilter.getInstance().get(),
        ignoresGlobal: ignoresGlobalQuery(noteSource, source),
    };
}

function isSafeInstruction(instruction: string): boolean {
    const trimmed = instruction.trim();
    const normalized = trimmed.toLowerCase();
    if (isVisualInstruction(trimmed) || safeQueryControls.has(normalized)) return true;

    const display = /^(?:show|hide) (.+)$/i.exec(trimmed);
    if (display && safeDisplayOptions.has(display[1].toLowerCase())) return true;
    if (/^limit groups (?:to )?\d+(?: tasks?)?$/i.test(trimmed)) return true;

    const columns = /^view columns by (.+)$/i.exec(trimmed);
    return columns !== null && isVisualInstruction('group by ' + columns[1]);
}

function hasSafeInstructions(source: string): boolean {
    return continueLines(source).every((statement) => isSafeInstruction(statement.anyContinuationLinesRemoved));
}

function containsDependencyExplanation(explanation: Explanation): boolean {
    if (explanation.children.length === 0) return dependencyInstruction.test(explanation.description.trim());
    return explanation.children.some(containsDependencyExplanation);
}

function hasDependencyFilter(query: Query): boolean {
    return query.filters.some((filter) => containsDependencyExplanation(filter.explanation));
}

function sampleWithoutLayout(query: Query, tasks: Task[]): VisualQuerySample {
    // Reuse parsed filters so source text, placeholders, and presets are not
    // reparsed. The plain-list sample omits query grouping and limits.
    const filterQuery = new Query('', query.tasksFile);
    query.filters.forEach((filter) => filterQuery.addFilter(filter));
    const sample = sampleQuery(filterQuery, tasks);
    return { mode: 'filter-only', ...sample };
}

/**
 * Safely preview a query assembled by the visual editor. Scripted and unknown
 * instructions are rejected before the Tasks query parser can expand them.
 */
export function sampleVisualQuery(
    tasks: Task[],
    source: string,
    file?: OptionalTasksFile,
    full: boolean | 'distinct-titles' = false,
): VisualQuerySample {
    const context = visualContext(source, file);
    const sources = [context.noteSource, source];
    if (!context.ignoresGlobal) sources.push(context.globalSource);

    if (!sources.every(hasSafeInstructions)) {
        return {
            mode: 'unavailable',
            reason: 'Предпросмотр недоступен для одной или нескольких инструкций этого запроса.',
        };
    }

    const query = getQueryForQueryRenderer(source, GlobalQuery.getInstance(), file);
    if (query.error) throw new Error(query.error);

    if (!full && hasDependencyFilter(query)) {
        return {
            mode: 'deferred',
            reason: 'Условия зависимостей требуют отдельного расчёта по полному списку задач.',
        };
    }

    const needsLayout =
        query.grouping.length > 0 || query.viewLayoutOptions.viewMode !== 'list' || query.taskGroupLimit !== undefined;
    if (!full && tasks.length >= complexSampleThreshold && needsLayout) {
        return sampleWithoutLayout(query, tasks);
    }

    // Looking beyond the first three can require a full sort. Only do it on request.
    const sample = full === 'distinct-titles' ? fullSample(query, tasks, exampleTitle) : sampleQuery(query, tasks);
    return { mode: 'exact', ...sample };
}

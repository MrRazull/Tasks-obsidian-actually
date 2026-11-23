import { DEFAULT_SYMBOLS } from '../TaskSerializer/DefaultTaskSerializer';
import { DATAVIEW_SYMBOLS } from '../TaskSerializer/DataviewTaskSerializer';
import { getSettings } from '../Config/Settings';
import { Task } from '../Task/Task';
import { TaskLocation } from '../Task/TaskLocation';
import { TasksFile } from '../Scripting/TasksFile';
import { TaskRegularExpressions } from '../Task/TaskRegularExpressions';
import { resolveTypedTaskDate } from '../DateTime/DateTools';
import type { DateInputOrder } from '../DateTime/DateInputOrder';
import type { DiaryDateMode, TaskDateRule, TaskDateRuleField } from '../Config/TaskDateRule';

export type AutoDateFieldState =
    { value: string | null; source: 'rule' | 'global'; ruleIndex?: number } | { value: 'manual'; source: 'manual' };

export type AutoDateFieldStates = Partial<Record<TaskDateRuleField, AutoDateFieldState>>;

export interface TaskDateRuleDecision {
    value: string | null;
    source: 'rule' | 'global';
    ruleIndex?: number;
}

export interface TaskDateRulesOptions {
    line: string;
    filePath: string;
    rules: TaskDateRule[];
    dateInputOrder: DateInputOrder;
    diaryDateMode: DiaryDateMode;
    diaryDate: string | null;
    referenceDate?: Date;
    createdDateEnabled?: boolean;
    includeGlobalCreatedDate?: boolean;
    disableCreatedDate?: boolean;
    dateSymbols?: TaskDateSymbols;
    autoFields?: AutoDateFieldStates;
}

export interface TaskDateSymbols {
    format: 'tasksPluginEmoji' | 'dataview';
    createdDateSymbol: string;
    startDateSymbol: string;
    scheduledDateSymbol: string;
    dueDateSymbol: string;
}

export interface TaskDateRulesResult {
    line: string;
    applied: Partial<Record<TaskDateRuleField, TaskDateRuleDecision>>;
    autoFields: AutoDateFieldStates;
}

const fields: TaskDateRuleField[] = ['created', 'start', 'scheduled', 'due'];
const fieldSymbols: Record<TaskDateRuleField, keyof Omit<TaskDateSymbols, 'format'>> = {
    created: 'createdDateSymbol',
    start: 'startDateSymbol',
    scheduled: 'scheduledDateSymbol',
    due: 'dueDateSymbol',
};

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getTaskDateSymbols(): TaskDateSymbols {
    if (getSettings().taskFormat === 'dataview') {
        return {
            format: 'dataview',
            createdDateSymbol: DATAVIEW_SYMBOLS.createdDateSymbol,
            startDateSymbol: DATAVIEW_SYMBOLS.startDateSymbol,
            scheduledDateSymbol: DATAVIEW_SYMBOLS.scheduledDateSymbol,
            dueDateSymbol: DATAVIEW_SYMBOLS.dueDateSymbol,
        };
    }
    return {
        format: 'tasksPluginEmoji',
        createdDateSymbol: DEFAULT_SYMBOLS.createdDateSymbol,
        startDateSymbol: DEFAULT_SYMBOLS.startDateSymbol,
        scheduledDateSymbol: DEFAULT_SYMBOLS.scheduledDateSymbol,
        dueDateSymbol: DEFAULT_SYMBOLS.dueDateSymbol,
    };
}

function dateMarker(
    line: string,
    field: TaskDateRuleField,
    dateSymbols: TaskDateSymbols,
): {
    tokenStart: number;
    valueStart: number;
    end: number;
    tokenEnd: number;
    value: string;
    format: TaskDateSymbols['format'];
} | null {
    const selectedSymbol = dateSymbols[fieldSymbols[field]];
    const alternatives =
        dateSymbols.format === 'tasksPluginEmoji' && field === 'scheduled'
            ? [selectedSymbol, '⌛']
            : dateSymbols.format === 'tasksPluginEmoji' && field === 'due'
              ? [selectedSymbol, '📆', '🗓']
              : [selectedSymbol];
    const escapedSymbols = alternatives.map(escapeRegExp);
    const symbolPattern = escapedSymbols.join('|');
    const match =
        dateSymbols.format === 'dataview'
            ? new RegExp(`(\\s{2,})(?:\\[|\\()(${symbolPattern})\\s+([^\\s\\]\\)]+)(?:\\]|\\))(?:,)?`).exec(line)
            : new RegExp(`(?:^|\\s)(${symbolPattern})\\uFE0F?\\s+(\\S+)`).exec(line);
    if (!match) {
        return null;
    }
    if (dateSymbols.format === 'dataview') {
        const valueStart = match.index + match[0].lastIndexOf(match[3]);
        return {
            tokenStart: match.index,
            valueStart,
            end: valueStart + match[3].length,
            tokenEnd: match.index + match[0].length,
            value: match[3],
            format: dateSymbols.format,
        };
    }
    const tokenStart = match.index + match[0].search(new RegExp(`(?:${symbolPattern})`));
    const valueStart = match.index + match[0].length - match[2].length;
    return {
        tokenStart,
        valueStart,
        end: valueStart + match[2].length,
        tokenEnd: valueStart + match[2].length,
        value: match[2],
        format: dateSymbols.format,
    };
}

export function readTaskDateMarkerValue(line: string, field: TaskDateRuleField): string | null {
    return dateMarker(line, field, getTaskDateSymbols())?.value ?? null;
}

function parseTask(line: string, filePath: string): Task | null {
    return Task.parseTaskSignifiers(line, TaskLocation.fromUnknownPosition(new TasksFile(filePath)), null);
}

function matchesFolder(ruleFolder: string, filePath: string): boolean {
    const folder = ruleFolder
        .trim()
        .replace(/^\/+|\/+$/g, '')
        .replace(/\\/g, '/');
    if (!folder || folder === '*') {
        return true;
    }
    const normalizedPath = filePath.replace(/\\/g, '/');
    return normalizedPath.startsWith(`${folder}/`);
}

function normalizeTag(tag: string): string {
    const trimmed = tag.trim();
    return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

function resolveRuleValue(
    field: TaskDateRuleField,
    value: string,
    dateInputOrder: DateInputOrder,
    referenceDate: Date,
    diaryDateMode: DiaryDateMode,
    diaryDate: string | null,
): string | null | undefined {
    const action = value.trim();
    if (!action) {
        return undefined;
    }
    if (action.toLowerCase() === 'none') {
        return null;
    }
    if (action.toLowerCase() === 'diary') {
        return diaryDateMode === 'write' && diaryDate ? diaryDate : null;
    }

    const relativeOffset = /^([+-])(\d+)\s*(d|w|mo|m|y)$/i.exec(action);
    if (relativeOffset) {
        const multiplier = relativeOffset[1] === '-' ? -1 : 1;
        const amount = Number(relativeOffset[2]) * multiplier;
        const unit = relativeOffset[3].toLowerCase();
        const momentUnit =
            unit === 'w' ? 'weeks' : unit === 'mo' || unit === 'm' ? 'months' : unit === 'y' ? 'years' : 'days';
        return window.moment(referenceDate).add(amount, momentUnit).format(TaskRegularExpressions.dateFormat);
    }

    const result = resolveTypedTaskDate(field, action, true, dateInputOrder, referenceDate);
    return result.isValid && result.date ? result.date.format(TaskRegularExpressions.dateFormat) : undefined;
}

export function inferDiaryDate(filePath: string, frontmatter?: Record<string, unknown>): string | null {
    const frontmatterDate = frontmatter?.date;
    if (frontmatterDate instanceof Date && !Number.isNaN(frontmatterDate.getTime())) {
        return frontmatterDate.toISOString().slice(0, 10);
    }
    if (typeof frontmatterDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(frontmatterDate)) {
        const parsed = window.moment(frontmatterDate, TaskRegularExpressions.dateFormat, true);
        if (parsed.isValid()) {
            return parsed.format(TaskRegularExpressions.dateFormat);
        }
    }

    const basename = filePath.replace(/\\/g, '/').split('/').pop() ?? '';
    const match = /^(\d{4}-\d{2}-\d{2})(?:\D.*)?(?:\.md)?$/i.exec(basename);
    if (!match) {
        return null;
    }
    const parsed = window.moment(match[1], TaskRegularExpressions.dateFormat, true);
    return parsed.isValid() ? parsed.format(TaskRegularExpressions.dateFormat) : null;
}

export function resolveTaskDateRuleDecisions(
    options: Omit<TaskDateRulesOptions, 'autoFields'>,
): Partial<Record<TaskDateRuleField, TaskDateRuleDecision>> {
    const task = parseTask(options.line, options.filePath);
    if (!task) {
        return {};
    }

    const diaryReference =
        options.diaryDateMode === 'infer' && options.diaryDate ? new Date(`${options.diaryDate}T12:00:00`) : undefined;
    const referenceDate = diaryReference ?? options.referenceDate ?? new Date();
    const tags = new Set(task.tags.map((tag) => normalizeTag(tag).toLocaleLowerCase()));
    const decisions: Partial<Record<TaskDateRuleField, TaskDateRuleDecision>> = {};

    for (const field of fields) {
        if (field === 'created' && options.disableCreatedDate) {
            continue;
        }
        const ruleIndex = options.rules.findIndex((rule) => {
            const action = rule[field]?.trim();
            return (
                Boolean(action) &&
                matchesFolder(rule.folder, options.filePath) &&
                tags.has(normalizeTag(rule.tag).toLocaleLowerCase())
            );
        });

        if (ruleIndex >= 0) {
            const value = resolveRuleValue(
                field,
                options.rules[ruleIndex][field],
                options.dateInputOrder,
                referenceDate,
                options.diaryDateMode,
                options.diaryDate,
            );
            if (value !== undefined) {
                decisions[field] = { value, source: 'rule', ruleIndex };
            }
        }
    }

    if (
        !options.disableCreatedDate &&
        !decisions.created &&
        options.includeGlobalCreatedDate &&
        options.createdDateEnabled
    ) {
        decisions.created = {
            value: window.moment(options.referenceDate ?? new Date()).format(TaskRegularExpressions.dateFormat),
            source: 'global',
        };
    }

    return decisions;
}

function addDateMarker(line: string, field: TaskDateRuleField, date: string, dateSymbols: TaskDateSymbols): string {
    const symbol = dateSymbols[fieldSymbols[field]];
    const anchor = /\s+\^([a-zA-Z0-9-]+)\s*$/.exec(line);
    const insertionPoint = anchor ? anchor.index : line.length;
    const prefix = line.slice(0, insertionPoint).replace(/\s+$/, '');
    const suffix = anchor ? ` ${anchor[0].trim()}` : '';
    const marker = dateSymbols.format === 'dataview' ? `[${symbol} ${date}]` : `${symbol} ${date}`;
    const separator = dateSymbols.format === 'dataview' ? '  ' : ' ';
    return `${prefix}${separator}${marker}${suffix}`;
}

function replaceDateMarker(line: string, marker: { valueStart: number; end: number }, date: string): string {
    return `${line.slice(0, marker.valueStart)}${date}${line.slice(marker.end)}`;
}

function removeDateMarker(
    line: string,
    marker: { tokenStart: number; tokenEnd: number; format: TaskDateSymbols['format'] },
): string {
    const tokenStart =
        marker.format === 'tasksPluginEmoji' && marker.tokenStart > 0 && line[marker.tokenStart - 1] === ' '
            ? marker.tokenStart - 1
            : marker.tokenStart;
    return `${line.slice(0, tokenStart)}${line.slice(marker.tokenEnd)}`.trimEnd();
}

/** Apply rule dates while preserving manual markers and any non-date text in the task line. */
export function applyTaskDateRulesToLine(options: TaskDateRulesOptions): TaskDateRulesResult {
    const applied = resolveTaskDateRuleDecisions(options);
    const dateSymbols = options.dateSymbols ?? getTaskDateSymbols();
    let line = options.line;
    const autoFields: AutoDateFieldStates = { ...options.autoFields };

    for (const field of fields) {
        const currentMarker = dateMarker(line, field, dateSymbols);
        const previous = autoFields[field];

        if (previous?.source === 'manual') {
            continue;
        }
        if (!previous && currentMarker) {
            // Existing date markers are user-authored and always win over rules.
            continue;
        }
        if (previous) {
            const unchanged =
                previous.value === null ? currentMarker === null : currentMarker?.value === previous.value;
            if (!unchanged) {
                autoFields[field] = { value: 'manual', source: 'manual' };
                continue;
            }
        }

        const decision = applied[field];
        if (!decision) {
            if (previous?.source === 'rule') {
                const marker = dateMarker(line, field, dateSymbols);
                if (marker) {
                    line = removeDateMarker(line, marker);
                }
                delete autoFields[field];
            }
            continue;
        }

        if (decision.value === null) {
            if (currentMarker && previous) {
                line = removeDateMarker(line, currentMarker);
            }
            autoFields[field] = { value: null, source: decision.source, ruleIndex: decision.ruleIndex };
            continue;
        }

        if (currentMarker) {
            line = replaceDateMarker(line, currentMarker, decision.value);
        } else {
            line = addDateMarker(line, field, decision.value, dateSymbols);
        }
        autoFields[field] = { value: decision.value, source: decision.source, ruleIndex: decision.ruleIndex };
    }

    return { line, applied, autoFields };
}

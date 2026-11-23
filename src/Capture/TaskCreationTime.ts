import { getSettings } from '../Config/Settings';
import { DATAVIEW_SYMBOLS } from '../TaskSerializer/DataviewTaskSerializer';
import { DEFAULT_SYMBOLS } from '../TaskSerializer/DefaultTaskSerializer';
import { isCreatedDateEnabled } from './CreatedDatePreference';
import type { AutoDateFieldStates } from './TaskDateRules';

const creationTimeMarkerRegex = /(?:^|\s)🕒\s+\d{2}:\d{2}(?=\s|$)/u;

/** Format a local wall-clock time as a task description marker. */
export function formatCreationTime(date: Date): string {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `🕒 ${hours}:${minutes}`;
}

/** Add a creation-time marker before task fields and a trailing block link. */
export function addCreationTimeMarker(line: string, marker: string): string {
    if (creationTimeMarkerRegex.test(line)) {
        return line;
    }

    const fieldRegexes =
        getSettings().taskFormat === 'dataview'
            ? Object.values(DATAVIEW_SYMBOLS.TaskFormatRegularExpressions)
            : Object.values(DEFAULT_SYMBOLS.TaskFormatRegularExpressions);
    const metadataStarts = fieldRegexes
        .map((regex) => new RegExp(regex.source.replace(/\$$/, ''), regex.flags).exec(line)?.index)
        .filter((index): index is number => index !== undefined);
    const blockLink = / \^[a-zA-Z0-9-]+$/u.exec(line);
    if (blockLink) {
        metadataStarts.push(blockLink.index);
    }

    let insertionPoint = metadataStarts.length > 0 ? Math.min(...metadataStarts) : line.length;
    while (insertionPoint > 0 && /\s/u.test(line[insertionPoint - 1])) {
        insertionPoint--;
    }
    const prefix = line.slice(0, insertionPoint).trimEnd();
    const suffix = line.slice(insertionPoint);
    const suffixSpacing = /^\s*/u.exec(suffix)?.[0] ?? '';
    const spacingBeforeSuffix = suffixSpacing || (suffix ? ' ' : '');
    const prefixWithMarker = prefix ? `${prefix} ${marker}` : marker;
    return `${prefixWithMarker}${spacingBeforeSuffix}${suffix.slice(suffixSpacing.length)}`.trimEnd();
}

/** Creation time follows the effective created-date preference, including a note override. */
export function isCreationTimeEnabled(
    timeSetting: boolean,
    globalCreatedDateSetting: boolean,
    frontmatter: Record<string, unknown> | undefined,
): boolean {
    return timeSetting && isCreatedDateEnabled(globalCreatedDateSetting, frontmatter);
}

/**
 * Return true when the text to the right of the cursor is entirely made of automatic task fields.
 * This lets a plain Enter continue the list from the end of the description without moving fields
 * such as a creation date onto the next task.
 */
export function isAutomaticTaskMetadataSuffix(
    line: string,
    cursorOffset: number,
    autoFields: AutoDateFieldStates | undefined,
    creationTimeMarker: string | undefined,
): boolean {
    let suffix = line.slice(cursorOffset).trimStart();
    if (!suffix) {
        return false;
    }

    const blockLink = /(?:^|\s)\^[a-zA-Z0-9-]+$/u.exec(suffix);
    if (blockLink) {
        suffix = suffix.slice(0, blockLink.index).trimEnd();
    }

    const dateSymbols = getSettings().taskFormat === 'dataview' ? DATAVIEW_SYMBOLS : DEFAULT_SYMBOLS;
    const fieldSymbols = {
        created: dateSymbols.createdDateSymbol,
        start: dateSymbols.startDateSymbol,
        scheduled: dateSymbols.scheduledDateSymbol,
        due: dateSymbols.dueDateSymbol,
    } as const;
    const availableDateFields = Object.entries(autoFields ?? {}).flatMap(([field, state]) => {
        if (!state || state.source === 'manual' || state.value === null || state.value === 'manual') {
            return [];
        }
        const symbol = fieldSymbols[field as keyof typeof fieldSymbols];
        if (!symbol) {
            return [];
        }
        return [
            {
                regex:
                    dateSymbols === DATAVIEW_SYMBOLS
                        ? new RegExp(
                              `^(?:\\[|\\()\\s*${escapeRegExp(symbol)}\\s+${escapeRegExp(state.value)}\\s*(?:\\]|\\))(?:\\s+|$)`,
                              'u',
                          )
                        : new RegExp(`^${escapeRegExp(symbol)}\\uFE0F?\\s+${escapeRegExp(state.value)}(?:\\s+|$)`, 'u'),
            },
        ];
    });

    let remaining = suffix;
    let foundAutomaticMarker = false;
    while (remaining) {
        if (creationTimeMarker && remaining.startsWith(creationTimeMarker)) {
            const afterMarker = remaining.slice(creationTimeMarker.length);
            if (!afterMarker || /^\s/u.test(afterMarker)) {
                remaining = afterMarker.trimStart();
                foundAutomaticMarker = true;
                continue;
            }
        }

        const dateField = availableDateFields.find(({ regex }) => regex.test(remaining));
        if (dateField) {
            const match = dateField.regex.exec(remaining);
            remaining = (match ? remaining.slice(match[0].length) : remaining).trimStart();
            foundAutomaticMarker = true;
            continue;
        }

        return false;
    }

    return foundAutomaticMarker;
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

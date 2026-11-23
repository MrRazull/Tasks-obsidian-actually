import type { PluginValue, ViewUpdate } from '@codemirror/view';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { type App, editorInfoField } from 'obsidian';
import { getSettings } from '../Config/Settings';
import { Task } from '../Task/Task';
import { TaskLocation } from '../Task/TaskLocation';
import { TasksFile } from '../Scripting/TasksFile';
import { isCreatedDateEnabled, readCreatedDateOverride } from './CreatedDatePreference';
import {
    addCreationTimeMarker,
    formatCreationTime,
    isAutomaticTaskMetadataSuffix,
    isCreationTimeEnabled,
} from './TaskCreationTime';
import {
    type AutoDateFieldStates,
    applyTaskDateRulesToLine,
    inferDiaryDate,
    readTaskDateMarkerValue,
} from './TaskDateRules';

const emptyMarkdownTask = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s*$/;

interface ChangedTaskLine {
    newLineNumber: number;
    before: string;
    after: string;
}

export function newTaskCaptureExtension(app: App) {
    return ViewPlugin.fromClass(
        class extends TaskCaptureExtension {
            constructor(view: EditorView) {
                super(view, app);
            }
        },
    );
}

class TaskCaptureExtension implements PluginValue {
    private readonly view: EditorView;
    private readonly app: App;
    private currentFilePath: string | null;
    private autoFieldsByLine = new Map<number, AutoDateFieldStates>();
    private pendingCreationMomentsByLine = new Map<number, Date>();
    private pendingAutomaticCaptureMomentsByLine = new Map<number, Date>();
    private creationTimeMarkersByLine = new Map<number, string>();
    private applyingAutomaticChanges = false;

    constructor(view: EditorView, app: App) {
        this.view = view;
        this.app = app;
        this.currentFilePath = view.state.field(editorInfoField).file?.path ?? null;
        this.view.dom.addEventListener('keydown', this.handleKeydown, true);
    }

    destroy(): void {
        this.view.dom.removeEventListener('keydown', this.handleKeydown, true);
    }

    update(update: ViewUpdate): void {
        const filePath = this.view.state.field(editorInfoField).file?.path ?? null;
        if (filePath !== this.currentFilePath) {
            this.currentFilePath = filePath;
            this.autoFieldsByLine.clear();
            this.pendingCreationMomentsByLine.clear();
            this.pendingAutomaticCaptureMomentsByLine.clear();
            this.creationTimeMarkersByLine.clear();
        }

        if (!update.docChanged) {
            return;
        }

        this.remapTrackedLines(update);
        this.remapPendingCreationTimes(update);
        this.remapPendingAutomaticCaptureMoments(update);
        this.remapCreationTimeMarkers(update);

        if (this.applyingAutomaticChanges) {
            this.clearPendingAutomaticCaptureMomentsInChangedRanges(update);
            this.discardStalePendingCreationTimes();
            return;
        }

        const typedText = update.transactions.some((transaction) => transaction.isUserEvent('input.type'));
        if (update.transactions.some((transaction) => transaction.isUserEvent('input.paste'))) {
            this.clearTrackedLinesInChangedRanges(update);
            this.clearPendingCreationMomentsInChangedRanges(update);
            this.clearPendingAutomaticCaptureMomentsInChangedRanges(update);
            this.discardStalePendingCreationTimes();
            return;
        }

        if (!typedText) {
            this.clearPendingAutomaticCaptureMomentsInChangedRanges(update);
            this.discardStalePendingCreationTimes();
            this.recordManualOverrides(update);
            return;
        }

        this.trackNewEmptyTaskContinuations(update);
        const candidates = this.changedTaskLines(update);
        if (candidates.length === 0) {
            this.discardStalePendingCreationTimes();
            return;
        }

        const file = this.view.state.field(editorInfoField).file;
        if (!file || file.extension !== 'md') {
            this.discardStalePendingCreationTimes();
            return;
        }

        const metadata = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const settings = getSettings();
        const createdDateEnabled = isCreatedDateEnabled(settings.autoCreatedDateInEditor, metadata);
        const creationTimeEnabled = isCreationTimeEnabled(
            settings.autoCreatedTimeInEditor,
            settings.autoCreatedDateInEditor,
            metadata,
        );
        const diaryDate = inferDiaryDate(file.path, metadata);
        const changedLines: Array<{ from: number; to: number; insert: string }> = [];
        const automaticStatesByLine = new Map<number, AutoDateFieldStates>();
        const creationTimeMarkersToApply = new Map<number, string>();

        for (const candidate of candidates) {
            const task = parseTask(candidate.after, file.path);
            if (!task || !task.description.trim()) {
                continue;
            }
            const previousTask = parseTask(candidate.before, file.path);
            const firstTitleCharacter = emptyMarkdownTask.test(candidate.before);
            const pendingAutomaticMoment = this.pendingAutomaticCaptureMomentsByLine.get(candidate.newLineNumber);
            const isInitialTitleEntry = firstTitleCharacter || pendingAutomaticMoment !== undefined;
            const tagsChanged = (previousTask?.tags.join('\u0000') ?? '') !== task.tags.join('\u0000');
            const isTrackedTask = this.autoFieldsByLine.has(candidate.newLineNumber);
            if (!isInitialTitleEntry && (!tagsChanged || !isTrackedTask)) {
                continue;
            }
            let line = candidate.after;
            const creationMoment =
                pendingAutomaticMoment ??
                (creationTimeEnabled ? this.pendingCreationMomentsByLine.get(candidate.newLineNumber) : undefined) ??
                new Date();
            if (isInitialTitleEntry) {
                this.pendingAutomaticCaptureMomentsByLine.set(candidate.newLineNumber, creationMoment);
            }
            if (isInitialTitleEntry && creationTimeEnabled) {
                const creationTime = formatCreationTime(creationMoment);
                const lineWithCreationTime = addCreationTimeMarker(line, creationTime);
                if (lineWithCreationTime !== line) {
                    line = lineWithCreationTime;
                    creationTimeMarkersToApply.set(candidate.newLineNumber, creationTime);
                }
            }
            const autoFields =
                pendingAutomaticMoment !== undefined ? {} : (this.autoFieldsByLine.get(candidate.newLineNumber) ?? {});
            const result = applyTaskDateRulesToLine({
                line,
                filePath: file.path,
                rules: settings.taskDateRules,
                dateInputOrder: settings.dateInputOrder,
                diaryDateMode: settings.diaryDateMode,
                diaryDate,
                referenceDate: creationMoment,
                createdDateEnabled,
                includeGlobalCreatedDate: isInitialTitleEntry,
                disableCreatedDate: readCreatedDateOverride(metadata) === 'disable',
                autoFields,
            });
            this.autoFieldsByLine.set(candidate.newLineNumber, result.autoFields);
            automaticStatesByLine.set(candidate.newLineNumber, result.autoFields);
            if (result.line !== candidate.after) {
                const newLine = update.state.doc.line(candidate.newLineNumber);
                changedLines.push(...makeMinimalLineChanges(newLine.from, candidate.after, result.line));
            } else if (isInitialTitleEntry) {
                this.pendingAutomaticCaptureMomentsByLine.delete(candidate.newLineNumber);
            }
        }

        this.discardStalePendingCreationTimes();

        if (changedLines.length > 0) {
            const cursor = mapCursorThroughChanges(update.state.selection.main.head, changedLines);
            queueMicrotask(() => {
                // The editor can receive another transaction before this microtask runs. Never
                // apply a date derived from stale text or move a cursor the user has already moved.
                if (
                    this.view.state !== update.state ||
                    (this.view.state.field(editorInfoField).file?.path ?? null) !== file.path
                ) {
                    this.deleteTrackedStates(automaticStatesByLine);
                    return;
                }
                this.applyingAutomaticChanges = true;
                try {
                    for (const [lineNumber, marker] of creationTimeMarkersToApply) {
                        this.creationTimeMarkersByLine.set(lineNumber, marker);
                    }
                    this.view.dispatch({
                        changes: changedLines,
                        selection: { anchor: cursor, head: cursor },
                    });
                } finally {
                    this.applyingAutomaticChanges = false;
                }
            });
        }
    }

    private remapTrackedLines(update: ViewUpdate): void {
        const remapped = new Map<number, AutoDateFieldStates>();
        for (const [lineNumber, autoFields] of this.autoFieldsByLine) {
            if (lineNumber > update.startState.doc.lines) {
                continue;
            }
            const oldPosition = update.startState.doc.line(lineNumber).from;
            const mappedPosition = update.changes.mapPos(oldPosition, -1);
            const newLineNumber = update.state.doc.lineAt(Math.min(mappedPosition, update.state.doc.length)).number;
            remapped.set(newLineNumber, autoFields);
        }
        this.autoFieldsByLine = remapped;
    }

    private remapPendingCreationTimes(update: ViewUpdate): void {
        const remapped = new Map<number, Date>();
        for (const [lineNumber, creationMoment] of this.pendingCreationMomentsByLine) {
            if (lineNumber > update.startState.doc.lines) {
                continue;
            }
            const oldPosition = update.startState.doc.line(lineNumber).from;
            const mappedPosition = update.changes.mapPos(oldPosition, -1);
            const newLineNumber = update.state.doc.lineAt(Math.min(mappedPosition, update.state.doc.length)).number;
            remapped.set(newLineNumber, creationMoment);
        }
        this.pendingCreationMomentsByLine = remapped;
    }

    private remapPendingAutomaticCaptureMoments(update: ViewUpdate): void {
        const remapped = new Map<number, Date>();
        for (const [lineNumber, creationMoment] of this.pendingAutomaticCaptureMomentsByLine) {
            if (lineNumber > update.startState.doc.lines) {
                continue;
            }
            const oldPosition = update.startState.doc.line(lineNumber).from;
            const mappedPosition = update.changes.mapPos(oldPosition, -1);
            const newLineNumber = update.state.doc.lineAt(Math.min(mappedPosition, update.state.doc.length)).number;
            remapped.set(newLineNumber, creationMoment);
        }
        this.pendingAutomaticCaptureMomentsByLine = remapped;
    }

    private remapCreationTimeMarkers(update: ViewUpdate): void {
        const remapped = new Map<number, string>();
        for (const [lineNumber, marker] of this.creationTimeMarkersByLine) {
            if (lineNumber > update.startState.doc.lines) {
                continue;
            }
            const oldPosition = update.startState.doc.line(lineNumber).from;
            const mappedPosition = update.changes.mapPos(oldPosition, -1);
            const newLineNumber = update.state.doc.lineAt(Math.min(mappedPosition, update.state.doc.length)).number;
            remapped.set(newLineNumber, marker);
        }
        this.creationTimeMarkersByLine = remapped;
    }

    private trackNewEmptyTaskContinuations(update: ViewUpdate): void {
        const filePath = this.view.state.field(editorInfoField).file?.path ?? '';
        const creationMoment = new Date();
        update.changes.iterChangedRanges((_oldFrom, _oldTo, newFrom, newTo) => {
            const newText = update.state.doc.sliceString(newFrom, newTo);
            if (!newText.includes('\n')) {
                return;
            }
            const insertedLines = new Set(newText.split('\n').map((line) => line.trim()));
            const firstLine = update.state.doc.lineAt(newFrom).number;
            const lastLine = update.state.doc.lineAt(newTo).number;
            for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber++) {
                const line = update.state.doc.line(lineNumber);
                if (
                    line.from < newFrom ||
                    line.from > newTo ||
                    !emptyMarkdownTask.test(line.text) ||
                    !insertedLines.has(line.text.trim())
                ) {
                    continue;
                }
                const previousLine = update.state.doc.line(lineNumber - 1);
                const previousTask = parseTask(previousLine.text, filePath);
                if (!previousTask || !previousTask.description.trim()) {
                    continue;
                }
                this.pendingCreationMomentsByLine.set(lineNumber, creationMoment);
            }
        });
    }

    private discardStalePendingCreationTimes(): void {
        for (const lineNumber of this.pendingCreationMomentsByLine.keys()) {
            if (
                lineNumber > this.view.state.doc.lines ||
                !emptyMarkdownTask.test(this.view.state.doc.line(lineNumber).text)
            ) {
                this.pendingCreationMomentsByLine.delete(lineNumber);
            }
        }

        for (const [lineNumber, marker] of this.creationTimeMarkersByLine) {
            if (lineNumber > this.view.state.doc.lines || !this.view.state.doc.line(lineNumber).text.includes(marker)) {
                this.creationTimeMarkersByLine.delete(lineNumber);
            }
        }

        const filePath = this.view.state.field(editorInfoField).file?.path ?? '';
        for (const lineNumber of this.pendingAutomaticCaptureMomentsByLine.keys()) {
            if (lineNumber > this.view.state.doc.lines) {
                this.pendingAutomaticCaptureMomentsByLine.delete(lineNumber);
                continue;
            }
            const task = parseTask(this.view.state.doc.line(lineNumber).text, filePath);
            if (!task || !task.description.trim()) {
                this.pendingAutomaticCaptureMomentsByLine.delete(lineNumber);
            }
        }
    }

    private deleteTrackedStates(statesByLine: Map<number, AutoDateFieldStates>): void {
        for (const state of statesByLine.values()) {
            for (const [lineNumber, trackedState] of this.autoFieldsByLine) {
                if (trackedState === state) {
                    this.autoFieldsByLine.delete(lineNumber);
                }
            }
        }
    }

    private readonly handleKeydown = (event: KeyboardEvent): void => {
        if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.isComposing ||
            event.defaultPrevented ||
            this.view.state.selection.ranges.length !== 1
        ) {
            return;
        }

        const selection = this.view.state.selection.main;
        if (!selection.empty) {
            return;
        }

        const line = this.view.state.doc.lineAt(selection.head);
        const cursorOffset = selection.head - line.from;
        if (
            !isAutomaticTaskMetadataSuffix(
                line.text,
                cursorOffset,
                this.autoFieldsByLine.get(line.number),
                this.creationTimeMarkersByLine.get(line.number),
            )
        ) {
            return;
        }

        this.view.dispatch({ selection: { anchor: line.to, head: line.to } });
    };

    private changedTaskLines(update: ViewUpdate): ChangedTaskLine[] {
        const changed: ChangedTaskLine[] = [];
        update.changes.iterChangedRanges((oldFrom, oldTo, newFrom, newTo) => {
            const oldText = update.startState.doc.sliceString(oldFrom, oldTo);
            const newText = update.state.doc.sliceString(newFrom, newTo);
            if (oldText.includes('\n') || newText.includes('\n')) {
                return;
            }
            const oldLine = update.startState.doc.lineAt(oldFrom);
            const newLine = update.state.doc.lineAt(newFrom);
            if (
                update.startState.doc.lineAt(oldTo).number !== oldLine.number ||
                update.state.doc.lineAt(newTo).number !== newLine.number
            ) {
                return;
            }
            changed.push({
                newLineNumber: newLine.number,
                before: oldLine.text,
                after: newLine.text,
            });
        });
        return changed;
    }

    private recordManualOverrides(update: ViewUpdate): void {
        const filePath = this.view.state.field(editorInfoField).file?.path ?? '';
        for (const candidate of this.changedTaskLines(update)) {
            const autoFields = this.autoFieldsByLine.get(candidate.newLineNumber);
            if (!autoFields) {
                continue;
            }
            const task = parseTask(candidate.after, filePath);
            if (!task || !task.description.trim()) {
                this.autoFieldsByLine.delete(candidate.newLineNumber);
                continue;
            }
            for (const field of Object.keys(autoFields) as Array<keyof AutoDateFieldStates>) {
                const state = autoFields[field];
                if (!state || state.source === 'manual') {
                    continue;
                }
                const current = readTaskDateMarkerValue(candidate.after, field);
                const unchanged = state.value === null ? current === null : current === state.value;
                if (!unchanged) {
                    autoFields[field] = { value: 'manual', source: 'manual' };
                }
            }
        }
    }

    private clearTrackedLinesInChangedRanges(update: ViewUpdate): void {
        update.changes.iterChangedRanges((_oldFrom, _oldTo, newFrom, newTo) => {
            const firstLine = update.state.doc.lineAt(newFrom).number;
            const lastLine = update.state.doc.lineAt(newTo).number;
            for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber++) {
                this.autoFieldsByLine.delete(lineNumber);
            }
        });
    }

    private clearPendingCreationMomentsInChangedRanges(update: ViewUpdate): void {
        update.changes.iterChangedRanges((_oldFrom, _oldTo, newFrom, newTo) => {
            const firstLine = update.state.doc.lineAt(newFrom).number;
            const lastLine = update.state.doc.lineAt(newTo).number;
            for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber++) {
                this.pendingCreationMomentsByLine.delete(lineNumber);
            }
        });
    }

    private clearPendingAutomaticCaptureMomentsInChangedRanges(update: ViewUpdate): void {
        update.changes.iterChangedRanges((_oldFrom, _oldTo, newFrom, newTo) => {
            const firstLine = update.state.doc.lineAt(newFrom).number;
            const lastLine = update.state.doc.lineAt(newTo).number;
            for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber++) {
                this.pendingAutomaticCaptureMomentsByLine.delete(lineNumber);
            }
        });
    }
}

function makeMinimalLineChanges(
    lineFrom: number,
    before: string,
    after: string,
): Array<{ from: number; to: number; insert: string }> {
    let prefixLength = 0;
    while (
        prefixLength < before.length &&
        prefixLength < after.length &&
        before[prefixLength] === after[prefixLength]
    ) {
        prefixLength++;
    }

    let suffixLength = 0;
    while (
        suffixLength < before.length - prefixLength &&
        suffixLength < after.length - prefixLength &&
        before[before.length - suffixLength - 1] === after[after.length - suffixLength - 1]
    ) {
        suffixLength++;
    }

    return [
        {
            from: lineFrom + prefixLength,
            to: lineFrom + before.length - suffixLength,
            insert: after.slice(prefixLength, after.length - suffixLength),
        },
    ];
}

function mapCursorThroughChanges(cursor: number, changes: Array<{ from: number; to: number; insert: string }>): number {
    let offset = 0;
    for (const change of changes) {
        if (cursor <= change.from) {
            break;
        }
        if (cursor <= change.to) {
            return change.from + offset + Math.min(cursor - change.from, change.insert.length);
        }
        offset += change.insert.length - (change.to - change.from);
    }
    return cursor + offset;
}

function parseTask(line: string, filePath: string): Task | null {
    return Task.parseTaskSignifiers(line, TaskLocation.fromUnknownPosition(new TasksFile(filePath)), null);
}

import { Editor, EditorSuggest, MarkdownView, Menu, Notice, Plugin, TFile } from 'obsidian';
import type { EditorPosition, EditorSuggestContext, EditorSuggestTriggerInfo } from 'obsidian';
import { addBoardMenu } from '../Commands/BoardTask';
import { getSettings } from '../Config/Settings';
import { i18n } from '../i18n/i18n';
import { applyTaskDateRulesToLine, inferDiaryDate } from './TaskDateRules';
import { CREATED_DATE_NOTE_PROPERTY, type CreatedDateOverride } from './CreatedDatePreference';
import { newTaskCaptureExtension } from './TaskCaptureExtension';
import { insertTaskLine } from './TaskCaptureHelpers';

export { insertTaskLine } from './TaskCaptureHelpers';

/** Register quick capture, inline date handling, and note-level created-date controls. */
export function registerTaskCapture(plugin: Plugin): void {
    const { app } = plugin;
    plugin.registerEditorExtension(newTaskCaptureExtension(app));
    plugin.registerEditorSuggest(new TaskCaptureSlashSuggest(app));

    plugin.addCommand({
        id: 'insert-task-line',
        name: i18n.t('taskCapture.insertCommand'),
        icon: 'list-plus',
        editorCallback: (editor) => insertTaskLine(editor),
    });

    plugin.addCommand({
        id: 'apply-task-date-rules',
        name: i18n.t('taskCapture.applyRulesCommand'),
        icon: 'calendar-check',
        editorCheckCallback: (checking, editor, info) => {
            const file = info.file;
            if (!file || file.extension !== 'md') {
                return false;
            }
            if (!checking) {
                applyDateRulesToSelection(editor, file, app);
            }
            return true;
        },
    });

    plugin.addRibbonIcon('list-plus', i18n.t('taskCapture.insertCommand'), () => {
        const view = app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) {
            new Notice(i18n.t('taskCapture.openNoteFirst'));
            return;
        }
        insertTaskLine(view.editor);
    });

    plugin.registerEvent(
        app.workspace.on('file-menu', (menu, file) => {
            if (file instanceof TFile && file.extension === 'md') {
                addCreatedDateMenu(menu, file, app);
            }
        }),
    );
    plugin.registerEvent(
        app.workspace.on('editor-menu', (menu, editor, info) => {
            const file = info.file;
            if (file && file.extension === 'md') {
                addCreatedDateMenu(menu, file, app);
                addBoardMenu(app, menu, editor, file);
            }
        }),
    );
}

interface TaskCaptureSuggestion {
    context: EditorSuggestContext;
}

export interface CaptureTriggerRange {
    /** Start of the text that the capture suggestion replaces. */
    startCh: number;
    /** The matched slash command. */
    query: string;
}

/**
 * Locate the task-capture slash command in the text before the cursor.
 *
 * Kanban uses '@' and '@@' as its own date/time triggers and deliberately keeps
 * them in the line (applyDate starts its replacement after the trigger). When the
 * user types `/task` right after such a trigger, the capture suggestion used to
 * replace only the slash command, leaving an orphan '@' in the note
 * ("@/task" -> "@- [ ] "). A single '@' or '@@' immediately before the command
 * is therefore absorbed into the replacement range. Text without a preceding
 * Kanban trigger keeps the previous range exactly.
 * See QA 2026-11-26 S-1a and DECISIONS D112.
 */
export function findCaptureTriggerRange(beforeCursor: string): CaptureTriggerRange | null {
    const trigger = ['/задача', '/task'].find((candidate) => beforeCursor.endsWith(candidate));
    if (!trigger) {
        return null;
    }

    const triggerStart = beforeCursor.length - trigger.length;
    const beforeTrigger = beforeCursor.slice(0, triggerStart);

    // Kanban recognises '@' only at the start of a line or after whitespace.
    // Absorb only such a trigger; an at-sign inside a word stays untouched.
    const isKanbanTriggerPosition = (text: string): boolean => text.length === 0 || /\s$/.test(text);
    let absorbedTrigger = 0;
    if (beforeTrigger.endsWith('@')) {
        const beforeSingleAt = beforeTrigger.slice(0, -1);
        if (isKanbanTriggerPosition(beforeSingleAt)) {
            absorbedTrigger = 1;
        }
        if (beforeSingleAt.endsWith('@')) {
            const beforeDoubleAt = beforeSingleAt.slice(0, -1);
            if (isKanbanTriggerPosition(beforeDoubleAt)) {
                absorbedTrigger = 2;
            }
        }
    }

    return { startCh: triggerStart - absorbedTrigger, query: trigger };
}

class TaskCaptureSlashSuggest extends EditorSuggest<TaskCaptureSuggestion> {
    onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile): EditorSuggestTriggerInfo | null {
        const line = editor.getLine(cursor.line);
        const range = findCaptureTriggerRange(line.slice(0, cursor.ch));
        if (!range) {
            return null;
        }

        return {
            start: { line: cursor.line, ch: range.startCh },
            end: { line: cursor.line, ch: cursor.ch },
            query: range.query,
        };
    }

    getSuggestions(context: EditorSuggestContext): TaskCaptureSuggestion[] {
        return [{ context }];
    }

    renderSuggestion(_value: TaskCaptureSuggestion, element: HTMLElement): void {
        element.setText(i18n.t('taskCapture.insertSuggestion'));
    }

    selectSuggestion(value: TaskCaptureSuggestion, _event: MouseEvent | KeyboardEvent): void {
        insertTaskLine(value.context.editor, value.context.start, value.context.end);
    }
}

function addCreatedDateMenu(menu: Menu, file: TFile, app: Plugin['app']): void {
    const current = app.metadataCache.getFileCache(file)?.frontmatter?.[CREATED_DATE_NOTE_PROPERTY];
    const currentMode: CreatedDateOverride = current === 'enable' || current === 'disable' ? current : 'inherit';
    const label = i18n.t('taskCapture.noteCreatedDate.title');

    for (const mode of ['inherit', 'enable', 'disable'] as const) {
        menu.addItem((item) => {
            item.setTitle(`${label} · ${i18n.t(`taskCapture.noteCreatedDate.${mode}`)}`)
                .setIcon(mode === currentMode ? 'check' : 'calendar-plus')
                .onClick(() => {
                    app.fileManager
                        .processFrontMatter(file, (frontmatter) => {
                            frontmatter[CREATED_DATE_NOTE_PROPERTY] = mode;
                        })
                        .catch((error: unknown) => {
                            console.error(error);
                            new Notice(i18n.t('taskCapture.noteCreatedDate.error'));
                        });
                });
        });
    }
}

function applyDateRulesToSelection(editor: Editor, file: TFile, app: Plugin['app']): void {
    const settings = getSettings();
    const metadata = app.metadataCache.getFileCache(file)?.frontmatter;
    const diaryDate = inferDiaryDate(file.path, metadata);
    const selectionStart = editor.getCursor('from');
    const selectionEnd = editor.getCursor('to');
    const firstLine = selectionStart.line;
    const lastLine = selectionEnd.line > firstLine && selectionEnd.ch === 0 ? selectionEnd.line - 1 : selectionEnd.line;
    const changes: Array<{ from: EditorPosition; to: EditorPosition; text: string }> = [];

    for (let lineNumber = firstLine; lineNumber <= lastLine; lineNumber++) {
        const line = editor.getLine(lineNumber);
        const result = applyTaskDateRulesToLine({
            line,
            filePath: file.path,
            rules: settings.taskDateRules,
            dateInputOrder: settings.dateInputOrder,
            diaryDateMode: settings.diaryDateMode,
            diaryDate,
        });
        if (result.line !== line) {
            changes.push({
                from: { line: lineNumber, ch: 0 },
                to: { line: lineNumber, ch: line.length },
                text: result.line,
            });
        }
    }

    if (changes.length === 0) {
        new Notice(i18n.t('taskCapture.noDateRulesApplied'));
        return;
    }
    editor.transaction({ changes });
    new Notice(i18n.t('taskCapture.dateRulesApplied', { count: changes.length }));
}

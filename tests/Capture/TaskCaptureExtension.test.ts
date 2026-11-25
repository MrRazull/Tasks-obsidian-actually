import { EditorSelection, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import moment from 'moment';
import type { App } from 'obsidian';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { newTaskCaptureExtension } from '../../src/Capture/TaskCaptureExtension';
import { createTFile, editorInfoField, setEditorInfoFile } from '../__mocks__/obsidian';

window.moment = moment;

describe('task capture extension', () => {
    let view: EditorView | undefined;

    beforeEach(() => {
        resetSettings();
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(2026, 10, 23, 9, 8, 15));
    });

    afterEach(() => {
        view?.destroy();
        view = undefined;
        vi.useRealTimers();
        resetSettings();
    });

    function createView(doc: string, frontmatter?: Record<string, unknown>): EditorView {
        const file = createTFile('Projects/Release.md');
        const app = {
            metadataCache: {
                getFileCache: vi.fn(() => (frontmatter ? { frontmatter } : undefined)),
            },
        } as unknown as App;
        const state = EditorState.create({
            doc,
            selection: { anchor: doc.length },
            extensions: [editorInfoField.init(() => ({ file })), newTaskCaptureExtension(app)],
        });
        view = new EditorView({ state, parent: document.body.appendChild(document.createElement('div')) });
        return view;
    }

    function typeText(editor: EditorView, text: string, userEvent = 'input.type'): void {
        const cursor = editor.state.selection.main.head;
        editor.dispatch({
            changes: { from: cursor, insert: text },
            selection: { anchor: cursor + text.length },
            annotations: Transaction.userEvent.of(userEvent),
        });
    }

    async function flushAutomaticChanges(): Promise<void> {
        await Promise.resolve();
    }

    function enableAutomaticCreatedDateAndTime(): void {
        updateSettings({ autoCreatedDateInEditor: true, autoCreatedTimeInEditor: true });
    }

    it('adds one local time while typing and keeps the default created date', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ');

        for (const character of 'Release') {
            typeText(editor, character);
            await flushAutomaticChanges();
        }

        expect(editor.state.doc.toString()).toBe('- [ ] Release 🕒 09:08 ➕ 2026-11-23');
    });

    it('preserves all cursor selections when adding automatic fields', async () => {
        updateSettings({ autoCreatedDateInEditor: true });
        const editor = createView('- [ ] \n- [ ] ');
        const firstCursor = editor.state.doc.line(1).from + 6;
        const secondCursor = editor.state.doc.line(2).from + 6;

        editor.dispatch({
            changes: [
                { from: firstCursor, insert: 'First' },
                { from: secondCursor, insert: 'Second' },
            ],
            selection: EditorSelection.create(
                [EditorSelection.cursor(firstCursor + 5), EditorSelection.cursor(secondCursor + 5 + 6)],
                0,
            ),
            annotations: Transaction.userEvent.of('input.type'),
        });
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] First \u2795 2026-11-23\n- [ ] Second \u2795 2026-11-23');
        expect(editor.state.selection.ranges.map((range) => range.head)).toEqual([
            editor.state.doc.line(1).text.indexOf(' \u2795'),
            editor.state.doc.line(2).from + editor.state.doc.line(2).text.indexOf(' \u2795'),
        ]);
        expect(editor.state.selection.mainIndex).toBe(0);
    });

    it('uses a per-note enable override when the global created date is off', async () => {
        updateSettings({ autoCreatedTimeInEditor: true });
        const editor = createView('- [ ] ', { 'tasks-created-date': 'enable' });

        typeText(editor, 'Release');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] Release 🕒 09:08 ➕ 2026-11-23');
    });

    it('does not add a time when a note disables the global created date', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ', { 'tasks-created-date': 'disable' });

        typeText(editor, 'Release');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] Release');
    });

    it('continues from the line end when Enter is pressed before automatic fields', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ');
        typeText(editor, 'First');
        await flushAutomaticChanges();

        const originalLine = editor.state.doc.line(1);
        const originalText = editor.state.doc.toString();
        editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

        expect(editor.state.doc.toString()).toBe(originalText);
        expect(editor.state.selection.main.head).toBe(originalLine.to);

        typeText(editor, '\n- [ ] ');
        vi.setSystemTime(new Date(2026, 10, 23, 9, 9, 15));
        typeText(editor, 'Second');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe(
            '- [ ] First 🕒 09:08 ➕ 2026-11-23\n- [ ] Second 🕒 09:08 ➕ 2026-11-23',
        );
    });

    it('uses the full Enter moment for both creation time and date rules across midnight', async () => {
        enableAutomaticCreatedDateAndTime();
        updateSettings({
            taskDateRules: [{ folder: 'Projects', tag: '#work', created: '', start: '', scheduled: '', due: 'today' }],
        });
        vi.setSystemTime(new Date(2026, 10, 23, 23, 59, 30));
        const editor = createView('- [ ] First');

        typeText(editor, '\n- [ ] ');
        vi.setSystemTime(new Date(2026, 10, 24, 0, 1, 15));
        typeText(editor, 'Second #work');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe(
            '- [ ] First\n- [ ] Second #work 🕒 23:59 ➕ 2026-11-23 📅 2026-11-23',
        );
    });

    it('uses the first-title date across midnight when creation time is disabled', async () => {
        updateSettings({ autoCreatedDateInEditor: true, autoCreatedTimeInEditor: false });
        vi.setSystemTime(new Date(2026, 10, 23, 23, 59, 30));
        const editor = createView('- [ ] First');

        typeText(editor, '\n- [ ] ');
        vi.setSystemTime(new Date(2026, 10, 24, 0, 1, 15));
        typeText(editor, 'Second');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] First\n- [ ] Second ➕ 2026-11-24');
    });

    it('clears pending time when the file changes in the same editor view', async () => {
        enableAutomaticCreatedDateAndTime();
        vi.setSystemTime(new Date(2026, 10, 23, 23, 58, 0));
        const editor = createView('- [ ] First');
        typeText(editor, '\n- [ ] ');

        vi.setSystemTime(new Date(2026, 10, 24, 9, 11, 0));
        editor.dispatch({ effects: setEditorInfoFile.of(createTFile('Projects/Other.md')) });
        typeText(editor, 'Next');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] First\n- [ ] Next 🕒 09:11 ➕ 2026-11-24');
    });

    it('retries a stale automatic update without losing the captured time', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ');

        typeText(editor, 'A');
        typeText(editor, 'B');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] AB 🕒 09:08 ➕ 2026-11-23');
    });

    it('lets a second Enter finish an empty continuation without adding a timestamp', () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] First');
        typeText(editor, '\n- [ ] ');
        const emptyLine = editor.state.doc.line(2);

        editor.dispatch({
            changes: { from: emptyLine.from, to: emptyLine.to, insert: '' },
            annotations: Transaction.userEvent.of('input.type'),
        });

        expect(editor.state.doc.toString()).toBe('- [ ] First\n');
    });

    it('does not add a timestamp to pasted text or edits to an existing task', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] Existing');

        typeText(editor, ' pasted', 'input.paste');
        typeText(editor, '!');
        await flushAutomaticChanges();

        expect(editor.state.doc.toString()).toBe('- [ ] Existing pasted!');
    });

    it('does not prepare Shift+Enter or Enter in the middle of the title', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ');
        typeText(editor, 'Release');
        await flushAutomaticChanges();
        const line = editor.state.doc.line(1);
        const beforeSuffix = line.text.indexOf('🕒');
        editor.dispatch({ selection: { anchor: line.from + beforeSuffix - 2 } });

        const middleCursor = editor.state.selection.main.head;
        editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(editor.state.selection.main.head).toBe(middleCursor);

        editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        expect(editor.state.selection.main.head).toBe(middleCursor);
    });

    it('leaves composing, prevented, and multi-cursor Enter events untouched', async () => {
        enableAutomaticCreatedDateAndTime();
        const editor = createView('- [ ] ');
        typeText(editor, 'Release');
        await flushAutomaticChanges();
        const line = editor.state.doc.line(1);
        const beforeSuffix = line.text.indexOf('🕒');
        const suffixPosition = line.from + beforeSuffix;
        editor.dispatch({ selection: { anchor: suffixPosition } });

        const composingEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
        Object.defineProperty(composingEvent, 'isComposing', { value: true });
        editor.contentDOM.dispatchEvent(composingEvent);
        expect(editor.state.selection.main.head).toBe(suffixPosition);

        const preventedEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        preventedEvent.preventDefault();
        editor.contentDOM.dispatchEvent(preventedEvent);
        expect(editor.state.selection.main.head).toBe(suffixPosition);

        const multiCursorSelection = EditorSelection.create([
            EditorSelection.cursor(suffixPosition),
            EditorSelection.cursor(line.to),
        ]);
        editor.dispatch({ selection: multiCursorSelection });
        editor.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(editor.state.selection.ranges.map((range) => range.head)).toEqual([suffixPosition, line.to]);
    });
});

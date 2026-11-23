import type { App, Editor, EditorSuggestContext } from 'obsidian';
import { getSettings, resetSettings } from '../../src/Config/Settings';
import { EditorSuggestor, type SuggestInfoWithContext } from '../../src/Suggestor/EditorSuggestorPopup';
import { createTFile } from '../__mocks__/obsidian';

describe('EditorSuggestor stale selections', () => {
    let suggestor: EditorSuggestor;
    let closeSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        resetSettings();
        const app = { scope: { register: vi.fn() } } as unknown as App;
        suggestor = new EditorSuggestor(app, getSettings(), { getTasks: () => [] } as any);
        closeSpy = vi.spyOn(suggestor, 'close');
    });

    afterEach(() => {
        resetSettings();
    });

    function setupSuggestion(options: {
        lines: string[];
        cursor: { line: number; ch: number };
        query?: string;
        contextLine?: number;
        suggestionType?: 'empty' | 'match';
    }) {
        const contentDOM = document.createElement('div');
        const dispatchedEvents: KeyboardEvent[] = [];
        contentDOM.addEventListener('keydown', (event) => dispatchedEvents.push(event as KeyboardEvent));
        const editor = {
            getCursor: vi.fn(() => options.cursor),
            getLine: vi.fn((line: number) => options.lines[line]),
            replaceRange: vi.fn(),
            setCursor: vi.fn(),
            cm: {
                contentDOM,
                state: { field: vi.fn(() => ({})) },
            },
        } as unknown as Editor;
        const context: EditorSuggestContext = {
            editor,
            file: createTFile('Project/Tasks.md'),
            start: { line: options.contextLine ?? 0, ch: 0 },
            end: { line: options.contextLine ?? 0, ch: (options.query ?? options.lines[0]).length },
            query: options.query ?? options.lines[0],
        };
        const suggestion: SuggestInfoWithContext = {
            suggestionType: options.suggestionType ?? 'match',
            displayText: '🔁 recurring (repeat)',
            appendText: '🔁 ',
            insertAt: 6,
            insertSkip: 1,
            context,
        };
        return { editor, contentDOM, dispatchedEvents, suggestion };
    }

    it('forwards Enter when the current same-line text no longer matches a suggestion', async () => {
        const liveLine = '- [ ] Native first task 🕒 23:58 ➕ 2026-11-23';
        const { editor, dispatchedEvents, suggestion } = setupSuggestion({
            lines: [liveLine],
            cursor: { line: 0, ch: 23 },
            query: '- [ ] N',
        });

        await suggestor.selectSuggestion(suggestion, new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(closeSpy).toHaveBeenCalledOnce();
        expect(editor.replaceRange).not.toHaveBeenCalled();
        expect(editor.setCursor).not.toHaveBeenCalled();
        expect(dispatchedEvents).toHaveLength(1);
        expect(dispatchedEvents[0].key).toBe('Enter');
        expect(dispatchedEvents[0].bubbles).toBe(true);
        expect(dispatchedEvents[0].cancelable).toBe(true);
    });

    it('closes without writing when a stale suggestion is clicked', async () => {
        const liveLine = '- [ ] Native first task 🕒 23:58 ➕ 2026-11-23';
        const { editor, dispatchedEvents, suggestion } = setupSuggestion({
            lines: [liveLine],
            cursor: { line: 0, ch: 23 },
            query: '- [ ] N',
        });

        await suggestor.selectSuggestion(suggestion, new MouseEvent('click'));

        expect(closeSpy).toHaveBeenCalledOnce();
        expect(editor.replaceRange).not.toHaveBeenCalled();
        expect(dispatchedEvents).toHaveLength(0);
    });

    it('closes without forwarding Enter after the caret moves to another line', async () => {
        const { editor, dispatchedEvents, suggestion } = setupSuggestion({
            lines: ['- [ ] Native first task', '- [ ] Another task'],
            cursor: { line: 1, ch: 10 },
            contextLine: 0,
        });

        await suggestor.selectSuggestion(suggestion, new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(closeSpy).toHaveBeenCalledOnce();
        expect(editor.replaceRange).not.toHaveBeenCalled();
        expect(dispatchedEvents).toHaveLength(0);
    });

    it('keeps a current suggestion selection intact', async () => {
        const liveLine = '- [ ] N';
        const { editor, suggestion } = setupSuggestion({
            lines: [liveLine],
            cursor: { line: 0, ch: liveLine.length },
        });

        await suggestor.selectSuggestion(suggestion, new MouseEvent('click'));

        expect(closeSpy).not.toHaveBeenCalled();
        expect(editor.replaceRange).toHaveBeenCalledWith('🔁 ', { line: 0, ch: 6 }, { line: 0, ch: 7 });
        expect(editor.setCursor).toHaveBeenCalledWith({ line: 0, ch: 9 });
    });

    it('uses the shared Enter dispatch for the empty suggestion', async () => {
        const line = '- [ ] Native first task';
        const { dispatchedEvents, suggestion } = setupSuggestion({
            lines: [line],
            cursor: { line: 0, ch: line.length },
            suggestionType: 'empty',
        });

        await suggestor.selectSuggestion(suggestion, new MouseEvent('click'));

        expect(closeSpy).toHaveBeenCalledOnce();
        expect(dispatchedEvents).toHaveLength(1);
        expect(dispatchedEvents[0].bubbles).toBe(true);
        expect(dispatchedEvents[0].cancelable).toBe(true);
    });

    it('does not forward a stale empty suggestion after the caret moves to another line', async () => {
        const { editor, dispatchedEvents, suggestion } = setupSuggestion({
            lines: ['- [ ] Native first task', '- [ ] Another task'],
            cursor: { line: 1, ch: 10 },
            contextLine: 0,
            suggestionType: 'empty',
        });

        await suggestor.selectSuggestion(suggestion, new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(closeSpy).toHaveBeenCalledOnce();
        expect(editor.replaceRange).not.toHaveBeenCalled();
        expect(dispatchedEvents).toHaveLength(0);
    });
});

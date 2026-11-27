import type { EditorPosition } from 'obsidian';
import { findCaptureTriggerRange } from '../../src/Capture/registerTaskCapture';

describe('findCaptureTriggerRange', () => {
    it('finds /task with no prefix', () => {
        expect(findCaptureTriggerRange('/task')).toEqual({ startCh: 0, query: '/task' });
    });

    it('finds /задача with no prefix', () => {
        expect(findCaptureTriggerRange('/задача')).toEqual({ startCh: 0, query: '/задача' });
    });

    it('finds /task after ordinary text', () => {
        expect(findCaptureTriggerRange('- [ ] note /task')).toEqual({ startCh: 11, query: '/task' });
    });

    it('absorbs a single Kanban date trigger before /task', () => {
        expect(findCaptureTriggerRange('@/task')).toEqual({ startCh: 0, query: '/task' });
    });

    it('absorbs a single Kanban date trigger before /задача', () => {
        expect(findCaptureTriggerRange('@/задача')).toEqual({ startCh: 0, query: '/задача' });
    });

    it('absorbs both characters of the Kanban time trigger', () => {
        expect(findCaptureTriggerRange('@@/task')).toEqual({ startCh: 0, query: '/task' });
    });

    it('absorbs the trigger on a task line with a global filter', () => {
        expect(findCaptureTriggerRange('- [ ] #task @/task')).toEqual({ startCh: 12, query: '/task' });
    });

    it('keeps the previous range when text before the trigger is not a Kanban trigger', () => {
        expect(findCaptureTriggerRange('mail@/task')).toEqual({ startCh: 5, query: '/task' });
    });

    it('keeps the previous range for a triple at-sign (not a Kanban trigger)', () => {
        expect(findCaptureTriggerRange('@@@/task')).toEqual({ startCh: 3, query: '/task' });
    });

    it('returns null when the slash command is not at the cursor', () => {
        expect(findCaptureTriggerRange('/task extra')).toBeNull();
        expect(findCaptureTriggerRange('plain text')).toBeNull();
        expect(findCaptureTriggerRange('')).toBeNull();
    });

    it('uses the last matching command when both are present', () => {
        expect(findCaptureTriggerRange('/задача /task')).toEqual({ startCh: 8, query: '/task' });
    });
});

describe('TaskCaptureSlashSuggest range (integration with the editor contract)', () => {
    function triggerFor(line: string): { start: EditorPosition; end: EditorPosition; query: string } | null {
        const range = findCaptureTriggerRange(line);
        if (!range) {
            return null;
        }
        return { start: { line: 0, ch: range.startCh }, end: { line: 0, ch: line.length }, query: range.query };
    }

    it('replaces the whole @/task fragment, not only /task', () => {
        const trigger = triggerFor('@/task');
        expect(trigger).not.toBeNull();
        expect(trigger?.start.ch).toBe(0);
        expect(trigger?.end.ch).toBe(6);
    });

    it('replaces the whole @@/task fragment', () => {
        const trigger = triggerFor('@@/task');
        expect(trigger?.start.ch).toBe(0);
        expect(trigger?.end.ch).toBe(7);
    });

    it('does not absorb an at-sign that is part of a word', () => {
        const trigger = triggerFor('mail@/task');
        expect(trigger?.start.ch).toBe(5);
    });
});

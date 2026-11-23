import type { App, TFile } from 'obsidian';
import { applyTaskLineChanges } from '../../src/Obsidian/TaskLineChanges';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { Task } from '../../src/Task/Task';
import { TaskLocation } from '../../src/Task/TaskLocation';

function taskAt(path: string, line: string, index: number): Task {
    return Task.fromLine({
        line,
        taskLocation: new TaskLocation(new TasksFile(path), index, 0, index, null),
        fallbackDate: null,
    })!;
}

function fakeVault(initial: Record<string, string>) {
    const notes = new Map(Object.entries(initial));
    const process = vi.fn(async (file: TFile, edit: (contents: string) => string) => {
        const after = edit(notes.get(file.path)!);
        notes.set(file.path, after);
        return after;
    });
    const app = {
        vault: {
            getFileByPath: (path: string) => (notes.has(path) ? { path, extension: 'md' } : null),
            read: async (file: TFile) => notes.get(file.path),
            process,
        },
        metadataCache: { getFileCache: () => null },
    } as unknown as App;
    return { app, notes, process };
}

describe('Previewed Markdown task edits', () => {
    it('changes selected lines and undoes them byte for byte', async () => {
        const initial = {
            'Plan.md': '# Plan\r\n- [ ] Review ^review\r\n    - Keep this\r\n',
            'Inbox.md': '- [ ] Reply\nFollow-up',
        };
        const { app, notes } = fakeVault(initial);
        const undo = await applyTaskLineChanges(app, [
            { task: taskAt('Plan.md', '- [ ] Review ^review\r', 1), line: '- [ ] Review ⏳ 2026-11-23 ^review' },
            { task: taskAt('Inbox.md', '- [ ] Reply', 0), line: '- [x] Reply' },
        ]);
        expect(notes.get('Plan.md')).toBe('# Plan\r\n- [ ] Review ⏳ 2026-11-23 ^review\r\n    - Keep this\r\n');
        expect(notes.get('Inbox.md')).toBe('- [x] Reply\nFollow-up');
        await undo();
        await undo();
        expect(Object.fromEntries(notes)).toEqual(initial);
    });

    it('validates every source before writing the first file', async () => {
        const { app, process } = fakeVault({ 'One.md': '- [ ] One', 'Two.md': '- [ ] Changed' });
        await expect(
            applyTaskLineChanges(app, [
                { task: taskAt('One.md', '- [ ] One', 0), line: '- [x] One' },
                { task: taskAt('Two.md', '- [ ] Two', 0), line: '- [x] Two' },
            ]),
        ).rejects.toThrow('A task changed');
        expect(process).not.toHaveBeenCalled();
    });

    it('preserves CRLF and the original anchor when applying recurrence lines at end of file', async () => {
        const original = '# Note\r\n- [ ] Daily 🔁 every day ^daily';
        const next = '- [ ] Daily 🔁 every day 📅 2026-11-23';
        const done = '- [x] Daily 🔁 every day ✅ 2026-11-22 ^daily';
        const { app, notes } = fakeVault({ 'Note.md': original });
        const undo = await applyTaskLineChanges(app, [
            {
                task: taskAt('Note.md', '- [ ] Daily 🔁 every day ^daily', 1),
                line: next,
                followingLines: [done],
            },
        ]);
        expect(notes.get('Note.md')).toBe(['# Note', next, done].join('\r\n'));
        await undo();
        expect(notes.get('Note.md')).toBe(original);
    });

    it('reverses an earlier write if a later file write fails', async () => {
        const initial = { 'One.md': '- [ ] One', 'Two.md': '- [ ] Two' };
        const { app, notes, process } = fakeVault(initial);
        process
            .mockImplementationOnce(async (file, edit) => {
                const next = edit(notes.get(file.path)!);
                notes.set(file.path, next);
                return next;
            })
            .mockRejectedValueOnce(new Error('File became unavailable'));

        await expect(
            applyTaskLineChanges(app, [
                { task: taskAt('One.md', '- [ ] One', 0), line: '- [x] One' },
                { task: taskAt('Two.md', '- [ ] Two', 0), line: '- [x] Two' },
            ]),
        ).rejects.toThrow('File became unavailable');
        expect(Object.fromEntries(notes)).toEqual(initial);
    });

    it('preserves subsequent note edits when undo conflicts', async () => {
        const { app, notes } = fakeVault({ 'One.md': '- [ ] One', 'Two.md': '- [ ] Two' });
        const undo = await applyTaskLineChanges(app, [
            { task: taskAt('One.md', '- [ ] One', 0), line: '- [x] One' },
            { task: taskAt('Two.md', '- [ ] Two', 0), line: '- [x] Two' },
        ]);
        notes.set('Two.md', '- [x] Two\nA later edit');
        await expect(undo()).rejects.toThrow('changed while the edit');
        expect(Object.fromEntries(notes)).toEqual({ 'One.md': '- [x] One', 'Two.md': '- [x] Two\nA later edit' });
    });

    it('rejects a duplicate selection without writing', async () => {
        const { app, process } = fakeVault({ 'Plan.md': '- [ ] Review' });
        const task = taskAt('Plan.md', '- [ ] Review', 0);
        await expect(
            applyTaskLineChanges(app, [
                { task, line: '- [x] Review' },
                { task, line: '- [ ] Review 📅 2026-11-24' },
            ]),
        ).rejects.toThrow('selected twice');
        expect(process).not.toHaveBeenCalled();
    });
});

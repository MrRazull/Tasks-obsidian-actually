import type { App } from 'obsidian';
import { createTFile } from '../__mocks__/obsidian';
import { getUnambiguousTaskSourceLine } from '../../src/Obsidian/File';
import type { Task } from '../../src/Task/Task';
import { getTaskContext } from '../../src/Api/getTaskContext';

vi.mock('../../src/Obsidian/File', () => ({ getUnambiguousTaskSourceLine: vi.fn() }));

function task(id: string, title: string, dependsOn: string[] = [], path = 'Board.md'): Task {
    return {
        id,
        path,
        dependsOn,
        originalMarkdown: '- [ ] ' + title,
        descriptionWithoutTags: title,
        status: { name: 'Todo' },
    } as Task;
}

describe('Links from board cards', () => {
    const source = task('two', 'Publish ^block', ['one', 'missing']);
    const previous = task('one', 'Review', [], 'Review.md');
    const next = task('three', 'Announce', ['two']);
    const file = createTFile(previous.path);
    const openFile = vi.fn();
    const getLeaf = vi.fn(() => ({ openFile }));
    const app = { vault: { getFileByPath: () => file }, workspace: { getLeaf } } as unknown as App;

    it('distinguishes a block from a dependency ID and never guesses missing or duplicate matches', () => {
        const all = [previous, source, next];
        expect(getTaskContext(app, all, source.path, '- [ ] Publish', 'two')).toBeUndefined();
        expect(getTaskContext(app, [...all, source], source.path, source.originalMarkdown)).toBeUndefined();
        expect(getTaskContext(app, all, source.path, '  - [ ] Publish ^block')).toBeUndefined();
        const result = getTaskContext(app, [...all, previous], source.path, '- [ ] Publish', 'block')!;
        expect(result.before).toHaveLength(0);
        expect(result.unresolved).toEqual(['one', 'missing']);
        const duplicate = getTaskContext(app, [...all, task('two', 'Other')], source.path, source.originalMarkdown)!;
        expect(duplicate.after).toHaveLength(0);
        expect(duplicate.unresolved).toContain('two');
    });

    it('opens the current source line in a separate tab and refuses an ambiguous source', async () => {
        const result = getTaskContext(app, [previous, source, next], source.path, '- [ ] Publish', 'block')!;
        expect(result.before[0].title).toBe('Review');
        expect(result.after[0].title).toBe('Announce');
        expect(result.unresolved).toEqual(['missing']);
        vi.mocked(getUnambiguousTaskSourceLine).mockResolvedValueOnce(undefined).mockResolvedValueOnce(0);
        expect(await result.before[0].open()).toBe(false);
        expect(getLeaf).not.toHaveBeenCalled();
        expect(await result.before[0].open()).toBe(true);
        expect(getLeaf).toHaveBeenCalledWith('tab');
        expect(openFile).toHaveBeenCalledWith(file, { eState: { line: 0 } });
    });
});

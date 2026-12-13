import moment from 'moment';
import type { MetadataCache, TFile, Vault, Workspace } from 'obsidian';
import { getUnambiguousTaskSourceLine, initializeFile, replaceTaskWithTasks } from '../../src/Obsidian/File';
import { Task } from '../../src/Task/Task';
import { TaskLocation } from '../../src/Task/TaskLocation';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { createTFile } from '../__mocks__/obsidian';

window.moment = moment;

function createTask(file: TFile, line: string, lineNumber: number): Task {
    const tasksFile = new TasksFile(file.path, {}, file);
    return Task.fromLine({
        line,
        taskLocation: new TaskLocation(tasksFile, lineNumber, 0, lineNumber, null),
        fallbackDate: null,
    })!;
}

function createFileHarness(initialMarkdown: string) {
    const file = createTFile('Plan.md');
    let markdown = initialMarkdown;
    let processQueue: Promise<void> = Promise.resolve();
    const writes: string[] = [];
    const read = vi.fn(async () => markdown);
    const modify = vi.fn(async (_file: TFile, content: string) => {
        markdown = content;
    });
    const process = vi.fn((_file: TFile, transform: (content: string) => string) => {
        const operation = processQueue.then(() => {
            const updated = transform(markdown);
            if (updated !== markdown) {
                markdown = updated;
                writes.push(updated);
            }
            return markdown;
        });
        processQueue = operation.then(
            () => undefined,
            () => undefined,
        );
        return operation;
    });
    const vault = {
        getFileByPath: (path: string) => (path === file.path ? file : null),
        read,
        modify,
        process,
    } as unknown as Vault;
    const metadataCache = {
        getFileCache: () => ({
            listItems: markdown
                .split(/\r\n|\n|\r/)
                .flatMap((line, lineNumber) =>
                    /^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]\]/.test(line)
                        ? [{ position: { start: { line: lineNumber } }, task: {} }]
                        : [],
                ),
        }),
    } as unknown as MetadataCache;

    initializeFile({ metadataCache, vault, workspace: {} as Workspace });

    return {
        file,
        read,
        modify,
        process,
        writes,
        get markdown() {
            return markdown;
        },
        set markdown(value: string) {
            markdown = value;
        },
    };
}

describe('replaceTaskWithTasks via vault.process', () => {
    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
    });

    it('keeps concurrent updates to separate tasks in the same file', async () => {
        const fixture = createFileHarness('# Plan\n- [ ] A\n- [ ] B');
        const taskA = createTask(fixture.file, '- [ ] A', 1);
        const taskB = createTask(fixture.file, '- [ ] B', 2);

        await Promise.all([
            replaceTaskWithTasks({ originalTask: taskA, newTasks: taskA.checkOrUncheck() }),
            replaceTaskWithTasks({ originalTask: taskB, newTasks: taskB.checkOrUncheck() }),
        ]);

        expect(fixture.markdown).toBe('# Plan\n- [x] A\n- [x] B');
        expect(fixture.process).toHaveBeenCalledTimes(2);
        expect(fixture.read).not.toHaveBeenCalled();
        expect(fixture.modify).not.toHaveBeenCalled();
    });

    it.each([
        ['LF', '\n'],
        ['CRLF', '\r\n'],
    ])('preserves %s while inserting recurrence replacements', async (_name, lineEnding) => {
        const recurringLine = '- [ ] Daily task 🔁 every day 📅 2024-02-13';
        const initial = `# Plan${lineEnding}${recurringLine}${lineEnding}Keep this line${lineEnding}`;
        const fixture = createFileHarness(initial);
        const task = createTask(fixture.file, `${recurringLine}${lineEnding === '\r\n' ? '\r' : ''}`, 1);
        const replacements = task.toggle();

        expect(replacements).toHaveLength(2);
        await replaceTaskWithTasks({ originalTask: task, newTasks: replacements });

        const expected = `# Plan${lineEnding}${replacements[0].toFileLineString()}${lineEnding}${replacements[1].toFileLineString()}${lineEnding}Keep this line${lineEnding}`;
        expect(fixture.markdown).toBe(expected);
    });

    it('matches FileParser CRLF tasks and preserves mixed endings outside the replacement', async () => {
        const recurringLine = '- [ ] Daily task 🔁 every day 📅 2024-02-13';
        const initial = `# Plan\r\n${recurringLine}\r\nKeep with LF\n- [ ] Keep with CR\r`;
        const fixture = createFileHarness(initial);
        // FileParser splits on LF, leaving the CRLF delimiter's CR in originalMarkdown.
        const task = createTask(fixture.file, `${recurringLine}\r`, 1);
        const replacements = task.toggle();

        expect(replacements).toHaveLength(2);
        await replaceTaskWithTasks({ originalTask: task, newTasks: replacements });

        const expected = `# Plan\r\n${replacements[0].toFileLineString()}\r\n${replacements[1].toFileLineString()}\r\nKeep with LF\n- [ ] Keep with CR\r`;
        expect(fixture.markdown).toBe(expected);
    });

    it('does not write when the original task has become stale', async () => {
        vi.useFakeTimers();
        const fixture = createFileHarness('# Plan\n- [ ] Original\n- [ ] Keep');
        const staleTask = createTask(fixture.file, '- [ ] Original', 1);
        fixture.markdown = '# Plan\n- [x] Replaced while the modal was open\n- [ ] Keep';

        const pending = replaceTaskWithTasks({ originalTask: staleTask, newTasks: staleTask.checkOrUncheck() });
        await vi.runAllTimersAsync();
        await pending;

        expect(fixture.markdown).toBe('# Plan\n- [x] Replaced while the modal was open\n- [ ] Keep');
        expect(fixture.writes).toHaveLength(0);
    });

    it('can remove a final line without adding a trailing newline', async () => {
        const fixture = createFileHarness('# Plan\n- [ ] Remove this');
        const task = createTask(fixture.file, '- [ ] Remove this', 1);

        await replaceTaskWithTasks({ originalTask: task, newTasks: [] });

        expect(fixture.markdown).toBe('# Plan\n');
    });

    it('rejects a failed strict write and never allows an unattended retry', async () => {
        const fixture = createFileHarness('- [ ] First');
        const task = createTask(fixture.file, fixture.markdown, 0);
        fixture.process.mockRejectedValueOnce(new Error('Read only'));
        await expect(
            replaceTaskWithTasks({ originalTask: task, newTasks: task.checkOrUncheck(), strict: true }),
        ).rejects.toThrow('Read only');
        expect(fixture.process).toHaveBeenCalledOnce();
        expect(fixture.writes).toEqual([]);
    });

    it('waits for metadata retry and checks against the newest bytes in the file', async () => {
        vi.useFakeTimers();
        const fixture = createFileHarness('- [ ] First');
        const task = createTask(fixture.file, fixture.markdown, 0);
        fixture.markdown = 'Index rebuilding';
        const pending = replaceTaskWithTasks({ originalTask: task, newTasks: task.checkOrUncheck(), strict: true });
        fixture.markdown = 'Heading\n- [ ] First';
        await vi.runAllTimersAsync();
        await pending;
        expect(fixture.markdown).toBe('Heading\n- [x] First');
    });

    it('refuses to open or write an ambiguous copy on the original line', async () => {
        vi.useFakeTimers();
        const fixture = createFileHarness('- [ ] First\n- [ ] First');
        const task = createTask(fixture.file, '- [ ] First', 0);
        const vault = { read: fixture.read } as unknown as Vault;
        await expect(getUnambiguousTaskSourceLine(task, vault, fixture.file)).resolves.toBeUndefined();
        const pending = expect(
            replaceTaskWithTasks({ originalTask: task, newTasks: task.checkOrUncheck(), strict: true }),
        ).rejects.toThrow('unique');
        await vi.runAllTimersAsync();
        await pending;
        expect(fixture.writes).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
    });
});

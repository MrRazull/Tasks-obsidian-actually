import type { App, Command, Editor, MarkdownFileInfo, Menu } from 'obsidian';
import type TasksPlugin from '../../src/main';
import { addBoardMenu, registerBoardCommands } from '../../src/Commands/BoardTask';
import { TaskLocation } from '../../src/Task/TaskLocation';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { boardActionFor, runBoardAction } from '../../src/ui/BoardNavigation';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { createTFile } from '../__mocks__/obsidian';

function boardFixture() {
    const file = createTFile('Notes/Release.md');
    const task = new TaskBuilder().path(file.path).lineNumber(7).description('Review').build();
    const api = {
        canOpen: vi.fn(() => false),
        open: vi.fn(async () => true),
        canLink: vi.fn(() => true),
        link: vi.fn(async () => true),
    };
    const plugins = { 'obsidian-kanban': { cardNavigation: api } };
    const commands: Command[] = [];

    const plugin = {
        app: { plugins: { plugins } },
        getTasks: vi.fn(() => {
            throw new Error('Unexpected index scan');
        }),
        addCommand: (command: Command) => commands.push(command),
        registerEvent: vi.fn(),
    } as unknown as TasksPlugin;
    registerBoardCommands(plugin);
    const getLine = vi.fn(() => task.originalMarkdown);
    const getCursor = vi.fn(() => ({ line: 7, ch: 0 }));
    const editor = { getCursor, getLine } as unknown as Editor;
    const info = { file } as MarkdownFileInfo;
    const command = (id: string) => commands.find((cmd) => cmd.id === id)!.editorCheckCallback!;
    return { task, api, plugin, plugins, editor, info, getCursor, getLine, command };
}

describe('Explicit board linking', () => {
    it('never links when checking commands or opening the editor menu, and passes the exact source line on click', () => {
        const { task, api, plugin, editor, info, command } = boardFixture();
        expect(command('link-task-to-board')(true, editor, info)).toBe(true);
        expect(command('show-task-on-board')(true, editor, info)).toBe(false);
        const item = {
            setIcon: vi.fn().mockReturnThis(),
            setTitle: vi.fn().mockReturnThis(),
            onClick: vi.fn().mockReturnThis(),
        };
        const menu = { addItem: (f: (entry: typeof item) => void) => f(item) };
        addBoardMenu(plugin.app, menu as unknown as Menu, editor, info.file!);
        expect(plugin.getTasks).not.toHaveBeenCalled();
        expect(item.setTitle).toHaveBeenCalledWith('Link to board');
        expect(api.link).not.toHaveBeenCalled();
        item.onClick.mock.calls[0][0]();
        expect(api.link).toHaveBeenCalledExactlyOnceWith(task.path, task.originalMarkdown, 7);
    });

    it('only offers the command on a task at the cursor and switches to opening after linking', () => {
        const { api, editor, info, getLine, command } = boardFixture();
        getLine.mockReturnValueOnce('ordinary note');
        expect(command('link-task-to-board')(false, editor, info)).toBe(false);
        getLine.mockReturnValueOnce('- [ ] ');
        expect(command('link-task-to-board')(false, editor, info)).toBe(false);
        expect(api.link).not.toHaveBeenCalled();
        expect(command('link-task-to-board')(false, editor, info)).toBe(true);
        api.canOpen.mockReturnValue(true);
        expect(command('link-task-to-board')(false, editor, info)).toBe(false);
        expect(command('show-task-on-board')(false, editor, info)).toBe(true);
        expect(api.link).toHaveBeenCalledOnce();
        expect(api.open).toHaveBeenCalledOnce();
    });

    it('never substitutes an action when the API changes, throws or disappears', async () => {
        const { task, api, plugin, plugins } = boardFixture();
        expect(boardActionFor(plugin.app, task)).toBe('link');
        api.canOpen.mockReturnValue(true);
        expect(await runBoardAction(plugin.app, task, 'link')).toBe(false);
        expect(api.open).not.toHaveBeenCalled();
        api.canOpen.mockReturnValue(false);
        expect(await runBoardAction(plugin.app, task, 'open')).toBe(false);
        expect(api.link).not.toHaveBeenCalled();
        api.canLink.mockImplementation(() => {
            throw new Error('plugin unloaded');
        });
        expect(boardActionFor(plugin.app, task)).toBeUndefined();
        Reflect.deleteProperty(plugins, 'obsidian-kanban');
        expect(await runBoardAction(plugin.app, task, 'link')).toBe(false);
        expect(boardActionFor({} as App, task)).toBeUndefined();
    });

    it('distinguishes a first line from an unknown location, including a renamed file', () => {
        const file = new TasksFile('note.md');
        const unknown = TaskLocation.fromUnknownPosition(file);
        expect(unknown.sourceLineNumber).toBe(-1);
        expect(unknown.fromRenamedFile(new TasksFile('renamed.md')).sourceLineNumber).toBe(-1);
        expect(new TaskLocation(file, 0, 0, 0, null).sourceLineNumber).toBe(0);
    });
});

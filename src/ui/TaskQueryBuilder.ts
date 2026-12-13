import { type Editor, MarkdownView, Notice, type TFile } from 'obsidian';
import type TasksPlugin from '../main';
import { TasksFile } from '../Scripting/TasksFile';
import { type QueryBlock, locateBlock, queryMarkdown, replaceBlockBody } from './TaskQueryBuilderModel';
import { TaskQueryBuilderModal } from './TaskQueryBuilderModal';

const title = 'Вставить или настроить список задач';
const conflict = 'Заметка изменилась. Откройте конструктор заново, чтобы сохранить актуальный текст.';

export function registerTaskQueryBuilder(plugin: TasksPlugin) {
    plugin.addCommand({
        id: 'task-query-builder',
        name: title,
        icon: 'list-filter',
        editorCallback: (editor, info) => {
            if (info.file) openEditor(plugin, editor, info.file);
        },
    });
    plugin.registerEvent(
        plugin.app.workspace.on('editor-menu', (menu, editor, info) => {
            const file = info.file;
            if (!file || file.extension !== 'md') return;
            menu.addItem((item) =>
                item
                    .setIcon('list-filter')
                    .setTitle(title)
                    .onClick(() => openEditor(plugin, editor, file)),
            );
        }),
    );
}

function taskFile(plugin: TasksPlugin, file: TFile) {
    return new TasksFile(file.path, plugin.app.metadataCache.getFileCache(file) ?? undefined, file);
}

function fromResult(lines: string[], source: string, hint?: number) {
    const matches = (block: QueryBlock | undefined) => block && block.source.trim() === source.trim();
    if (hint !== undefined) {
        try {
            const block = locateBlock(lines, hint);
            if (matches(block)) return block!;
        } catch {
            /* The editor may have moved. Require a single verified match below. */
        }
    }
    const candidates: number[] = [];
    for (const [index, line] of lines.entries())
        if (/^((?: {0,3}> ?)* {0,3})(`{3,}|~{3,})\s*tasks\s*$/i.test(line)) candidates.push(index);
    if (candidates.length === 1) {
        const only = locateBlock(lines, candidates[0]);
        if (matches(only)) return only!;
    }
    throw new Error(
        'Не удалось однозначно определить запрос. Поставьте курсор в нужный блок Tasks и откройте конструктор из меню редактора.',
    );
}

function openEditor(plugin: TasksPlugin, editor: Editor, file: TFile, source?: string, hint?: number) {
    try {
        const original = editor.getValue();
        const lines = original.split(/\r?\n/);
        const cursor = editor.getCursor().line;
        const block = source === undefined ? locateBlock(lines, cursor) : fromResult(lines, source, hint);
        const path = file.path;
        new TaskQueryBuilderModal(
            plugin,
            taskFile(plugin, file),
            block?.source,
            (query) => {
                const active = plugin.app.workspace.activeEditor;
                if (
                    active?.editor !== editor ||
                    active.file !== file ||
                    file.path !== path ||
                    editor.getValue() !== original
                )
                    throw new Error(conflict);
                if (block) {
                    if (query === block.source) return;
                    editor.replaceRange(
                        queryMarkdown(query, block) + '\n',
                        { line: block.start + 1, ch: 0 },
                        { line: block.end, ch: 0 },
                    );
                } else {
                    const line = lines[cursor];
                    const at = { line: cursor, ch: line.length };
                    // Leave the surrounding text and any existing selection untouched.
                    editor.replaceRange((line.length ? '\n' : '') + queryMarkdown(query) + '\n', at);
                }
            },
            !block && !!lines[cursor],
        ).open();
    } catch (error) {
        new Notice(error instanceof Error ? error.message : conflict);
    }
}

export function addBuilderToResults(
    plugin: TasksPlugin,
    content: HTMLElement,
    path: string | undefined,
    source: string,
    section: () => number | undefined,
) {
    const toolbar = content.querySelector<HTMLElement>('.plugin-tasks-toolbar');
    if (
        !path ||
        !toolbar ||
        !content.closest('.workspace-leaf-content[data-type="markdown"]') ||
        content.closest('.markdown-embed')
    )
        return;
    const button = toolbar.createEl('button', {
        cls: 'tasks-query-builder-open',
        text: 'Настроить список задач',
        attr: { type: 'button' },
    });
    button.dataset.queryBuilderOpen = '';
    button.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file || !view || file.path !== path) {
            new Notice('Откройте заметку с исходным запросом.');
            return;
        }
        try {
            const hint = section();
            if (view.getMode() === 'source') {
                openEditor(plugin, view.editor, file, source, hint);
                return;
            }
            const original = await plugin.app.vault.read(file);
            const lines = original.split(/\r?\n/);
            const block = fromResult(lines, source, hint);
            new TaskQueryBuilderModal(plugin, taskFile(plugin, file), block.source, async (query) => {
                if (query === block.source) return;
                if (view.file !== file || file.path !== path || view.getMode() !== 'preview') throw new Error(conflict);
                const hasPendingEdits = () =>
                    plugin.app.workspace.getLeavesOfType('markdown').some((leaf) => {
                        const other = leaf.view;
                        return (
                            other instanceof MarkdownView &&
                            other.file === file &&
                            other.getMode() === 'source' &&
                            other.editor.getValue().replace(/\r\n/g, '\n') !== lines.join('\n')
                        );
                    });
                await plugin.app.vault.process(file, (current) => {
                    if (current !== original || file.path !== path || hasPendingEdits()) throw new Error(conflict);
                    return replaceBlockBody(original, block, query);
                });
            }).open();
        } catch (error) {
            new Notice(error instanceof Error ? error.message : conflict);
        }
    });
}

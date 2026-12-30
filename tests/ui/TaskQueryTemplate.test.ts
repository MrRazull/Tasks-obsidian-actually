import moment from 'moment';
import type TasksPlugin from '../../src/main';
import { EnableJsInTasksQueries } from '../../src/Config/EnableJsInTasksQueries';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings } from '../../src/Config/Settings';
import { Query } from '../../src/Query/Query';
import { TasksFile } from '../../src/Scripting/TasksFile';
import { TaskQueryBuilderModal } from '../../src/ui/TaskQueryBuilderModal';
import {
    canPreview,
    dynamicFileFilter,
    emptyFields,
    fieldError,
    querySample,
    readQuery,
} from '../../src/ui/TaskQueryBuilderModel';
import { isVisualInstruction, readVisualQuery } from '../../src/ui/TaskQueryVisualModel';
import { sampleVisualQuery } from '../../src/ui/TaskQueryVisualPreview';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;
const pathA = 'Афиша/План.md';
const pathB = 'Сцена/План.md';
const portable = 'path regex matches /^{{query.file.pathRegex}}$/';
const task = (path: string, title = 'Пример') => new TaskBuilder().path(path).description(title).build();
const fixed = (path: string) => readQuery('').write({ ...emptyFields, filePaths: [path] });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    GlobalQuery.getInstance().reset();
    resetSettings();
    document.body.replaceChildren();
});

it.each([false, true])('binds only the literal note path with JavaScript enabled = %s', (enabled) => {
    vi.spyOn(EnableJsInTasksQueries.getInstance(), 'get').mockReturnValue(enabled);
    const identity = readQuery('').write({ ...emptyFields, dynamicFile: true });
    expect(identity).toBe(portable);
    const paths = [
        pathA,
        pathB,
        'Копия/' + pathA,
        'План.md',
        'план.md',
        'Встречи (+)/[сцена] ^.~$01|*?.md',
        'Файл/{{query.file.path}} "OR" \x60💡\x60.md',
        'Файл/{{query.file.missing()}}.md',
        'Раздел/{{query.file.pathRegex}}.md',
        'A&B/номер #1.md',
        'Файл/Имя\nс переносом.md',
    ];
    const tasks = paths.map((path, i) => task(path, String(i)));
    for (const [i, path] of paths.entries()) {
        const file = new TasksFile(path);
        const query = new Query(identity, file);
        expect(query.error).toBeUndefined();
        expect(querySample(tasks, identity, file)).toMatchObject({ count: 1, examples: [tasks[i]] });
        expect(sampleVisualQuery(tasks, identity, file)).toMatchObject({
            mode: 'exact',
            count: 1,
            examples: [tasks[i]],
        });
    }
});

it('reuses one block after copy and rename while a pinned file stays put', () => {
    const tasks = [task(pathA), task(pathB), task(pathB), task('Другое/План.md')];
    expect(querySample(tasks, portable, new TasksFile(pathA))?.count).toBe(1);
    expect(querySample(tasks, portable, new TasksFile(pathB))?.count).toBe(2);
    expect(querySample(tasks, fixed(pathA), new TasksFile(pathB))?.count).toBe(1);
    const renamed = 'Новая папка/План.md';
    const moved = [task(renamed), task('Другое/План.md')];
    expect(querySample(moved, portable, new TasksFile(renamed))?.count).toBe(1);
    expect(querySample(moved, fixed(pathA), new TasksFile(renamed))?.count).toBe(0);
});

it('honours the file defaults, global query, advanced conditions and limit', () => {
    const file = new TasksFile(pathA);
    vi.spyOn(file, 'hasProperty').mockImplementation((name) => name === 'TQ_extra_instructions');
    vi.spyOn(file, 'property').mockReturnValue('description does not include local');
    GlobalQuery.getInstance().set('description does not include global');
    const tasks = [
        task(pathA, 'XX first'),
        task(pathA, 'YY second'),
        task(pathA, 'XX local'),
        task(pathA, 'YY global'),
        task(pathA, 'ZZ'),
        task(pathB, 'XX another file'),
    ];
    const advanced = '(description includes XX) OR (description includes YY)';
    const model = readVisualQuery(advanced + '\nlimit to 1');
    const source = model.write({ ...model.values, dynamicFile: true }, model.conditions);
    const reopened = readVisualQuery(source);
    expect(reopened.values.dynamicFile).toBe(true);
    expect(reopened.conditions).toHaveLength(1);
    expect(reopened.custom).toBe(0);
    expect(reopened.write(reopened.values, reopened.conditions)).toBe(source);
    expect(sampleVisualQuery(tasks, source, file)).toMatchObject({ mode: 'exact', count: 1, total: 2 });
    expect(sampleVisualQuery(tasks, source + '\nignore global query', file)).toMatchObject({
        mode: 'exact',
        count: 1,
        total: 3,
    });
    const changed = reopened.write(reopened.values, []);
    expect(changed).toContain(portable);
    expect(changed).not.toContain('description includes');
});

it('does not turn custom paths, continuations or a partial placeholder into the managed scope', () => {
    const file = new TasksFile(pathA);
    const hand = [
        'path includes {{query.file.path}}',
        'path regex matches /^{{query.file.path}}$/',
        'path regex matches /^{{query.file.pathRegex}}$/i',
        'path regex matches /^{{query.file.pathRegex}}.*$/',
        'description includes {{query.file.pathRegex}}',
        'path regex matches /^{{query.file.pathRegex.toString()}}$/',
        'filter by function true',
    ];
    for (const line of hand) {
        const model = readVisualQuery(line);
        expect(model.values.dynamicFile).toBe(false);
        expect(model.write({ ...model.values, dynamicFile: true }, model.conditions)).toBe(line + '\n' + portable);
        expect(isVisualInstruction(line)).toBe(false);
        expect(canPreview(line, file)).toBe(false);
        expect(sampleVisualQuery([], line, file).mode).toBe('unavailable');
    }
    const raw = '# portable\npath includes Work/\n# Keep me\ndescription includes both \\\n' + portable;
    expect(readQuery(raw).values.dynamicFile).toBe(false);
    expect(readQuery(raw).write({ ...readQuery(raw).values, status: 'done' })).toBe(raw + '\ndone');
});

it('keeps duplicates and conflicting source instructions locked and editable rules separate', () => {
    for (const raw of [portable + '\n' + portable, portable + '\n' + fixed(pathA), fixed(pathA) + '\n' + portable]) {
        const model = readVisualQuery(raw + '\nnot done');
        expect(model.locked.has('filePaths')).toBe(true);
        expect(model.write(emptyFields, [])).toBe(raw);
    }
    const conflict = { ...emptyFields, dynamicFile: true, filePaths: [pathA] };
    expect(fieldError(conflict)).toBeTruthy();
    expect(() => readQuery('').write(conflict)).toThrow();
    expect(fieldError({ ...emptyFields, dynamicFile: true }, '')).toBeTruthy();
    const longest = 'X'.repeat(494) + '.md';
    expect(fieldError({ ...emptyFields, dynamicFile: true }, longest)).toBe('');
    expect(new Query(portable, new TasksFile(longest)).error).toBeUndefined();
    expect(fieldError({ ...emptyFields, dynamicFile: true }, 'X' + longest)).toBeTruthy();
    expect(new Query(portable, new TasksFile('X' + longest)).error).toBeTruthy();
    expect(canPreview(portable)).toBe(false);
    expect(new Query(portable).error).toBeTruthy();
    expect(new Query(portable, new TasksFile('')).error).toBeTruthy();
});

function open(path = pathA, initial?: string) {
    const getMarkdownFiles = vi.fn(() => [pathA, pathB].map((path) => ({ path })));
    const save = vi.fn();
    const plugin = {
        app: { vault: { getMarkdownFiles }, workspace: { on: vi.fn(), offref: vi.fn() } },
        getState: () => 'Warm',
        getTasks: () => [task(pathA, 'Афиша'), task(pathB, 'Свет'), task(pathB, 'Звук')],
    };
    const modal = new TaskQueryBuilderModal(plugin as unknown as TasksPlugin, new TasksFile(path), initial, save);
    document.body.append(modal.contentEl);
    modal.onOpen();
    const get = (name: string) => modal.contentEl.querySelector<HTMLButtonElement>('[data-query-' + name + ']')!;
    const update = () => vi.advanceTimersByTime(250);
    return { get, save, update, modal, getMarkdownFiles };
}

it('previews the destination, switches from pinned to portable, copies only the expression and reopens it', () => {
    const { get, save, update, getMarkdownFiles } = open();
    get('file-current').click();
    update();
    expect(get('preview').textContent).toContain(fixed(pathA));
    get('file-dynamic').click();
    update();
    expect(get('file-chip')).toBeNull();
    expect(get('file-dynamic-chip')).not.toBeNull();
    expect(get('file-dynamic-path').textContent).toBe(pathA);
    expect(get('summary').textContent).toContain('Из заметки со списком');
    expect(get('preview').textContent).toContain(portable);
    expect(get('preview').textContent).not.toContain(pathA);
    expect(get('count').textContent).toContain('1 задача');
    expect(get('file-dynamic').getAttribute('aria-pressed')).toBe('true');
    expect(getMarkdownFiles).not.toHaveBeenCalled();
    get('apply').click();
    expect(save).toHaveBeenCalledWith('not done\n' + dynamicFileFilter);
    const copy = open(pathB, save.mock.calls[0][0]);
    copy.update();
    expect(copy.get('file-dynamic-path').textContent).toBe(pathB);
    expect(copy.get('count').textContent).toContain('2 задачи');
    expect(copy.get('file-dynamic-chip')).not.toBeNull();
    copy.get('file-current').click();
    copy.update();
    expect(copy.get('file-dynamic-chip')).toBeNull();
    expect(copy.get('file-dynamic-path')).toBeNull();
    expect(copy.get('preview').textContent).toContain(fixed(pathB));
    expect(copy.get('preview').textContent).not.toContain(portable);
});

it('clears and restores the portable chip, then removes only the source from a complex list', () => {
    const extra = '(description includes Свет) OR (description includes Звук)\nlimit to 1\n# оставить';
    const { get, save, update } = open(pathB, portable + '\n' + extra);
    update();
    expect(get('group')).not.toBeNull();
    expect(get('count').textContent).toContain('1 задача');
    expect(get('count').textContent).toContain('Из 2 совпадений');
    get('reset').click();
    update();
    expect(get('file-dynamic-chip')).toBeNull();
    get('reset').click();
    update();
    expect(get('file-dynamic-chip')).not.toBeNull();
    expect(get('group')).not.toBeNull();
    get('file-dynamic-remove').click();
    expect(document.activeElement).toBe(get('file-dynamic'));
    get('apply').click();
    expect(save).toHaveBeenCalledWith(extra);
});

it('does not silently replace a selection of other files or overwrite a locked source', () => {
    const { get, update } = open(pathA, fixed(pathB));
    expect(get('file-dynamic').disabled).toBe(true);
    get('file-dynamic').click();
    update();
    expect(get('preview').textContent).toContain(fixed(pathB));
    get('files-clear').click();
    get('file-dynamic').click();
    get('files').click();
    get('file-option').click();
    update();
    expect(get('file-dynamic-chip')).toBeNull();
    expect(get('file-chip').dataset.queryFileChip).toBe(pathA);
    const locked = open(pathA, portable + '\n' + fixed(pathB));
    expect(locked.get('file-dynamic').disabled).toBe(true);
    locked.get('reset').click();
    locked.get('apply').click();
    expect(locked.save).toHaveBeenCalledWith(portable + '\n' + fixed(pathB));
});

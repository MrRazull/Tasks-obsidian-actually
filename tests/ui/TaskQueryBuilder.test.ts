import moment from 'moment';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings } from '../../src/Config/Settings';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { TasksFile } from '../../src/Scripting/TasksFile';
import {
    calendarModes,
    canPreview,
    choices,
    emptyFields,
    fieldError,
    locateBlock,
    queryMarkdown,
    querySample,
    readQuery,
    replaceBlockBody,
} from '../../src/ui/TaskQueryBuilderModel';

window.moment = moment;
afterEach(() => {
    GlobalQuery.getInstance().reset();
    resetSettings();
});

describe('Task query builder', () => {
    for (const [key, options] of Object.entries(choices)) {
        for (const [query] of options.slice(1)) {
            it('uses the Tasks engine for ' + query, () => {
                expect(readQuery(query).values[key as keyof typeof emptyFields]).toBe(query);
                expect(querySample([new TaskBuilder().description('Example').build()], query)).toBeDefined();
            });
        }
    }

    it('shows effective limited results without changing the task array', () => {
        const tasks = ['Beta', 'Alpha', 'Gamma'].map((name) =>
            new TaskBuilder()
                .description(name)
                .path('Work/' + name + '.md')
                .build(),
        );
        GlobalQuery.getInstance().set('description does not include Gamma');
        const result = querySample(tasks, 'path includes Work/\nsort by description\nlimit to 1')!;
        expect(result.count).toBe(1);
        expect(result.total).toBe(2);
        expect(result.examples).toEqual([tasks[1]]);
        expect(tasks[0].description).toBe('Beta');
    });

    it('writes and reads all standard fields, including syntax accepted for tags', () => {
        const values = {
            ...emptyFields,
            status: 'not done',
            path: 'Projects/My team/',
            tag: '#team',
            limit: '12',
            group: 'group by folder',
            sort: 'sort by due',
            due: 'due today',
        };
        const query = readQuery('').write(values);
        expect(readQuery(query).values).toEqual(values);
        expect(() => querySample([], query)).not.toThrow();
    });

    it('combines exact files with OR and the other conditions with AND', () => {
        const files = ['Проекты/План.md', 'Inbox/Список.md'];
        const tasks = [
            ['Проекты/План.md', 'Отчёт первый'],
            ['Inbox/Список.md', 'Отчёт второй'],
            ['Inbox/План.md', 'Отчёт в другом файле'],
            ['Archive/Проекты/План.md', 'Отчёт в архиве'],
            ['Inbox/Список.md', 'Прочее'],
            ['Inbox/список.md', 'Отчёт с другим регистром'],
            ['Проекты/План.md.backup.md', 'Отчёт в копии'],
        ].map(([path, description]) => new TaskBuilder().path(path).description(description).build());
        const query = readQuery('').write({ ...emptyFields, filePaths: [...files, files[0]], description: 'Отчёт' });
        expect(readQuery(query).values.filePaths).toEqual(files);
        const sample = querySample(tasks, query);
        expect(sample?.count).toBe(2);
        expect(new Set(sample?.examples)).toEqual(new Set(tasks.slice(0, 2)));
        const model = readQuery(query);
        const single = model.write({ ...model.values, filePaths: files.slice(1) });
        expect(querySample(tasks, single)?.examples).toEqual([tasks[1]]);
        expect(model.write({ ...model.values, filePaths: [] })).toBe('description includes Отчёт');
    });

    it('escapes special characters in file paths and chunks a long list for the Tasks engine', () => {
        const files = [
            'Проекты/План (1) [A] + итог.md',
            'Templates/{{query.file.path}} `draft` "NOT" - a|b.md',
            'Темы/Доклад✨.md',
            ...Array.from({ length: 150 }, (_, i) => `Проекты/Папка ${i}/Длинное имя документа ${i}.md`),
        ];
        const query = readQuery('').write({ ...emptyFields, filePaths: files });
        expect(query).toContain('" OR "');
        expect(query).not.toContain('{{');
        expect(queryMarkdown(query).split('```')).toHaveLength(3);
        expect(readQuery(query).values.filePaths).toEqual(files);
        expect(canPreview(query)).toBe(true);
        const tasks = [...files, 'Inbox/План (1) [A] + итог.md'].map((path) => new TaskBuilder().path(path).build());
        expect(querySample(tasks, query)?.count).toBe(files.length);
    });

    it('preserves legacy path conditions, handwriting and duplicates', () => {
        const filter = readQuery('').write({ ...emptyFields, filePaths: ['Work/План.md'] });
        const raw = 'path includes Work/\npath regex matches /Plan.*/i\n# Keep this line';
        const source = raw + '\n' + filter;
        const model = readQuery(source);
        expect(model.values.path).toBe('Work/');
        expect(model.values.filePaths).toEqual(['Work/План.md']);
        expect(model.write({ ...model.values, filePaths: [] })).toBe(raw);
        expect(canPreview(source)).toBe(false);
        const duplicate = readQuery(filter + '\n' + filter);
        expect(duplicate.locked.has('filePaths')).toBe(true);
        expect(duplicate.write(emptyFields)).toBe(filter + '\n' + filter);
    });

    it('validates paths and continues rejecting arbitrary expressions in the preview', () => {
        for (const path of [
            'Directory',
            './Test.md',
            '../Test.md',
            '/Test.md',
            'C:/Test.md',
            'A//B.md',
            'A\\B.md',
            'x'.repeat(500) + '.md',
        ])
            expect(fieldError({ ...emptyFields, filePaths: [path] })).toBeTruthy();
        for (const line of [
            'path regex matches /^(?:A.*\\.md)$/',
            'path regex matches /^(?:A\\.md)$/i',
            '"path regex matches /^(?:A\\.md)$/" OR "filter by function true"',
        ]) {
            expect(readQuery(line).values.filePaths).toEqual([]);
            expect(canPreview(line)).toBe(false);
        }
    });

    it('changes just the owned line, keeping repeated fields, comments, continuations and custom instructions', () => {
        const source = [
            '# Important',
            'not done',
            'hide backlink',
            'sort by priority',
            'sort by due',
            'path includes {{query.file.path}}',
            'description includes first \\',
            'done',
            '',
        ].join('\n');
        const model = readQuery(source);
        expect(model.write(model.values)).toBe(source);
        expect(model.write({ ...model.values, status: 'done' })).toBe(source.replace('not done', 'done'));
        expect(model.values.path).toBe('');
        expect(model.custom).toBeGreaterThan(0);
    });

    it('locates the exact block and preserves block quote nesting', () => {
        const lines = ['Title', '> ```tasks', '> not done', '> hide edit button', '> ```', 'End'];
        const block = locateBlock(lines, 3)!;
        expect(block).toEqual({ start: 1, end: 4, prefix: '> ', source: 'not done\nhide edit button' });
        expect(queryMarkdown('done\nhide edit button', block)).toBe('> done\n> hide edit button');
        expect(locateBlock(lines, 5)).toBeUndefined();
        expect(queryMarkdown('done')).toBe('```tasks\ndone\n```');
    });

    it('rejects unfinished fences, examples and YAML frontmatter', () => {
        expect(() => locateBlock(['```tasks', 'done'], 1)).toThrow();
        expect(() => locateBlock(['````md', '```tasks', 'done', '```', '````'], 2)).toThrow();
        expect(() => locateBlock(['---', 'x: 1', '---'], 1)).toThrow();
    });

    it('rejects invalid limits and instruction injection', () => {
        for (const limit of ['0', '-1', '1.5', '2e3']) expect(fieldError({ ...emptyFields, limit })).toBeTruthy();
        expect(fieldError({ ...emptyFields, path: 'A\nignore global query' })).toBeTruthy();
        expect(fieldError({ ...emptyFields, tag: '{{query.file.path}}' })).toBeTruthy();
        expect(fieldError(emptyFields)).toBe('');
    });

    it.each(calendarModes)('round trips the calendar option %s', (mode) => {
        const due = mode + ' 2026-12-19';
        const fields = { ...emptyFields, due, description: 'План', priority: 'priority above medium' };
        const source = readQuery('').write(fields);
        expect(readQuery(source).values).toEqual(fields);
        expect(querySample([], source)).toBeDefined();
        expect(fieldError({ ...emptyFields, due: mode })).not.toBe('');
    });

    it('never previews dynamic content from the block, file, global query or presets', () => {
        const file = new TasksFile('Test.md');
        for (const expression of [
            'preset mine',
            'filter by function true',
            'sort by function task.path',
            'group by function task.path',
            'path includes {{query.file.path}}',
            'description includes text \\',
        ]) {
            expect(querySample([], expression, file)).toBeUndefined();
            GlobalQuery.getInstance().set(expression);
            expect(querySample([], 'not done', file)).toBeUndefined();
            GlobalQuery.getInstance().reset();
        }
        vi.spyOn(file, 'hasProperty').mockImplementation((name) => name === 'TQ_extra_instructions');
        vi.spyOn(file, 'property').mockReturnValue('preset mine');
        expect(canPreview('not done', file)).toBe(false);
    });

    it('preserves repeated limits, duplicate tags and unsupported dates when resetting other fields', () => {
        const raw = 'limit 10\nlimit to 3 tasks\ntags include #work\ntags include #time\ndue next month';
        const model = readQuery('done\n' + raw);
        expect([...model.locked]).toEqual(['limit', 'tag', 'due']);
        expect(model.write(emptyFields)).toBe(raw);
        expect(readQuery('limit to 3 tasks').values.limit).toBe('3');
    });

    it('keeps mixed line endings outside the edited block, including a final line without a newline', () => {
        const start = 'Before\r\nText\n> ~~~tasks\r\n';
        const end = '> ~~~\nFooter\r\nMore';
        const text = start + '> not done\r\n' + end;
        const block = locateBlock(text.split(/\r?\n/), 3)!;
        expect(replaceBlockBody(text, block, 'done\nhide tags')).toBe(start + '> done\r\n> hide tags\r\n' + end);
        expect(replaceBlockBody(text, block, block.source)).toBe(text);
    });
});

import type { OptionalTasksFile } from '../Scripting/TasksFile';
import { escapeQueryFilePath } from '../Scripting/KnownPlaceholderResolver';
import type { Task } from '../Task/Task';
import { GlobalQuery } from '../Config/GlobalQuery';
import { nextSevenDays } from '../DateTime/DateParser';
import { QueryFileDefaults } from '../Query/QueryFileDefaults';
import { sampleQuery } from '../Query/QuerySample';
import { getQueryForQueryRenderer } from '../Query/QueryRendererHelper';

export const upcomingDue = 'due ' + nextSevenDays;
export const upcomingLabel = 'Ближайшие 7 дней, включая сегодня';
export const dynamicFileFilter = 'path regex matches /^{{query.file.pathRegex}}$/';

export const choices = {
    status: [
        ['', 'Все задачи'],
        ['not done', 'Невыполненные'],
        ['done', 'Выполненные'],
    ],
    due: [
        ['', 'Любой срок'],
        ['due today', 'Сегодня'],
        ['due tomorrow', 'Завтра'],
        ['due before today', 'До сегодняшнего дня'],
        ['due before tomorrow', 'До конца дня'],
        ['due this week', 'На этой неделе'],
        [upcomingDue, upcomingLabel],
        ['no due date', 'Без срока'],
        ['has due date', 'Есть срок'],
    ],
    priority: [
        ['', 'Любой приоритет'],
        ['priority above medium', 'Высокий и выше'],
        ['priority is highest', 'Наивысший'],
        ['priority is high', 'Высокий'],
        ['priority is medium', 'Средний'],
        ['priority is low', 'Низкий'],
        ['priority is lowest', 'Самый низкий'],
        ['priority is none', 'Без приоритета'],
    ],
    sort: [
        ['', 'По умолчанию'],
        ['sort by due', 'Сначала ближайшие'],
        ['sort by priority', 'По приоритету'],
        ['sort by description', 'По названию'],
        ['sort by created reverse', 'Сначала новые'],
        ['sort by scheduled', 'По плановой дате'],
    ],
    group: [
        ['', 'Без группировки'],
        ['group by filename', 'По заметке'],
        ['group by heading', 'По заголовку раздела'],
        ['group by folder', 'По папке'],
        ['group by due', 'По сроку'],
        ['group by status', 'По статусу'],
        ['group by tags', 'По тегам'],
    ],
};

export const calendarModes = [
    ['due on', 'В конкретный день'],
    ['due on or before', 'Не позднее даты'],
    ['due on or after', 'Начиная с даты'],
    ['due before', 'Раньше даты'],
    ['due after', 'Позже даты'],
];

export function calendarValue(value: string) {
    const match = /^(due (?:on or before|on or after|before|after|on)) (\d{4}-\d\d-\d\d)$/i.exec(value);
    return match && { mode: match[1].toLowerCase(), date: match[2] };
}

export const emptyFields = {
    status: '',
    due: '',
    path: '',
    filePaths: [] as string[],
    dynamicFile: false,
    tag: '',
    description: '',
    priority: '',
    sort: '',
    group: '',
    limit: '',
};
export type Fields = typeof emptyFields;
export type Field = keyof Fields;
const keys = Object.keys(emptyFields) as Field[];
const prefixes: Partial<Record<Field, string>> = {
    path: 'path includes ',
    tag: 'tags include ',
    description: 'description includes ',
    limit: 'limit to ',
};

const fileFilterPrefix = 'path regex matches /';
const filePatternStart = '^(?:';
const filePatternEnd = ')$';
const filePatternOverhead = filePatternStart.length + filePatternEnd.length;
// Match the pattern length allowed by Tasks' RegexMatcher. Chunk long lists so
// the resulting Markdown also works with the released plugin.
const maxFilePatternLength = 500;

function filePathError(path: string, overhead = filePatternOverhead) {
    if (
        !/\.md$/i.test(path) ||
        /[\\\0]|^[A-Za-z]:/.test(path) ||
        path.split('/').some((part) => !part || part === '.' || part === '..')
    )
        return 'Укажите путь к Markdown-файлу от корня хранилища.';
    if (escapeQueryFilePath(path).length + overhead > maxFilePatternLength)
        return 'Путь к одному из файлов слишком длинный для фильтра Tasks.';
    return '';
}

function writeFileFilter(paths: string[]) {
    const groups: string[] = [];
    let alternatives: string[] = [];
    let length = filePatternOverhead;
    const flush = () => {
        groups.push(fileFilterPrefix + filePatternStart + alternatives.join('|') + filePatternEnd + '/');
        alternatives = [];
        length = filePatternOverhead;
    };
    for (const path of new Set(paths)) {
        const literal = escapeQueryFilePath(path);
        if (alternatives.length && length + 1 + literal.length > maxFilePatternLength) flush();
        length += literal.length + Number(alternatives.length > 0);
        alternatives.push(literal);
    }
    if (alternatives.length) flush();
    return groups.length > 1 ? groups.map((group) => '"' + group + '"').join(' OR ') : (groups[0] ?? '');
}

function readFileFilter(line: string) {
    const prefix = fileFilterPrefix + filePatternStart;
    const suffix = filePatternEnd + '/';
    const groups =
        line.startsWith('"' + prefix) && line.endsWith(suffix + '"') ? line.slice(1, -1).split('" OR "') : [line];
    const paths: string[] = [];
    for (const group of groups) {
        if (!group.startsWith(prefix) || !group.endsWith(suffix)) return;
        const pattern = group.slice(prefix.length, -suffix.length);
        for (const [part] of pattern.matchAll(/(?:\\.|[^\\|])+/g)) {
            const path = part.replace(
                /\\(?:u([\da-f]{4})|(.))/g,
                (_match, unicode: string | undefined, literal: string) =>
                    unicode === undefined ? literal : String.fromCharCode(parseInt(unicode, 16)),
            );
            if (filePathError(path)) return;
            paths.push(path);
        }
    }
    // Only round-trip instructions the form can generate verbatim. This also
    // keeps arbitrary handwritten expressions out of automatic previews.
    if (paths.length && writeFileFilter(paths) === line) return paths;
    return undefined;
}

// Both source modes own the same slot. A mixed or repeated source locks it.
type Instruction = [Exclude<Field, 'filePaths' | 'dynamicFile'>, string] | ['filePaths', string[] | 'dynamic'];

function instruction(line: string): Instruction | undefined {
    const value = line.trim();
    if (value === dynamicFileFilter) return ['filePaths', 'dynamic'];
    if (!value || value.includes('{{')) return;
    if (value.startsWith(fileFilterPrefix) || value.startsWith('"' + fileFilterPrefix)) {
        const paths = readFileFilter(value);
        return paths ? ['filePaths', paths] : undefined;
    }
    const lower = value.toLowerCase();
    for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
        if (choices[key].some(([query]) => query === lower)) return [key, lower];
    }
    if (calendarValue(value)) return ['due', value.toLowerCase()];
    const limit = /^limit (?:to )?([1-9]\d*)(?: tasks?)?$/i.exec(value);
    if (limit) return ['limit', limit[1]];
    const match = /^(path includes|description includes|tags? includes?)\s+(.+)$/i.exec(value);
    if (!match) return;
    const prefix = match[1].toLowerCase();
    if (prefix === 'description includes') return ['description', match[2]];
    return [prefix === 'path includes' ? 'path' : 'tag', match[2]];
}

/** Preserve every untouched instruction, comment and continuation, even on a preset change. */
export function readQuery(source: string) {
    const values = { ...emptyFields };
    const lines = source === '' ? [] : source.split('\n');
    const slots = new Map<Field, number>();
    const locked = new Set<Field>();
    let continuation = false,
        custom = 0;
    for (const [index, line] of lines.entries()) {
        const part = continuation;
        continuation = /\\\s*$/.test(line);
        const item = !continuation && !part ? instruction(line) : undefined;
        if (!item || slots.has(item[0])) {
            // Stacked sort/group instructions are ordered. Other duplicates cannot
            // be represented by one field, and a later limit overrides an earlier one.
            if (item && item[0] !== 'sort' && item[0] !== 'group') locked.add(item[0]);
            if (!item && !part) {
                if (/^\s*(?:due|(?:no|has) due date)\b/i.test(line)) locked.add('due');
                if (/^\s*limit\s+(?!groups\b)/i.test(line)) locked.add('limit');
                if (/^\s*priority\b/i.test(line)) locked.add('priority');
            }
            if (line.trim() && !line.trimStart().startsWith('#')) custom++;
            continue;
        }
        slots.set(item[0], index);
        if (item[0] === 'filePaths') {
            if (item[1] === 'dynamic') values.dynamicFile = true;
            else values.filePaths = item[1];
        } else values[item[0]] = item[1];
    }
    function write(next: Fields) {
        const output: (string | undefined)[] = [...lines];
        const added: string[] = [];
        for (const key of keys) {
            if (key === 'dynamicFile' || locked.has(key)) continue;
            let updated: string | undefined;
            if (key === 'filePaths') {
                if (
                    next.dynamicFile === values.dynamicFile &&
                    next.filePaths.length === values.filePaths.length &&
                    next.filePaths.every((path, i) => path === values.filePaths[i])
                )
                    continue;
                if (next.dynamicFile && next.filePaths.length) throw new Error(sourceConflict);
                updated = next.dynamicFile ? dynamicFileFilter : writeFileFilter(next.filePaths) || undefined;
            } else {
                if (next[key] === values[key]) continue;
                const value = next[key].trim();
                updated = value ? (prefixes[key] ?? '') + value : undefined;
            }
            const index = slots.get(key);
            if (index === undefined) {
                if (updated) added.push(updated);
            } else output[index] = updated;
        }
        const kept = output.filter((line): line is string => line !== undefined);
        // A trailing continuation must not absorb a newly added instruction.
        return (continuation ? [...added, ...kept] : [...kept, ...added]).join('\n');
    }
    return { values, custom, locked, write };
}

const sourceConflict = 'Выберите либо конкретные файлы, либо заметку со списком.';

export function fieldError(fields: Fields, destination?: string) {
    if (fields.dynamicFile && fields.filePaths.length) return sourceConflict;
    if (fields.dynamicFile && destination !== undefined) {
        const error = filePathError(destination, '^$'.length);
        if (error) return error;
    }
    if (calendarModes.some(([mode]) => mode === fields.due)) return 'Выберите дату в календаре.';
    if (fields.limit && (!/^[1-9]\d*$/.test(fields.limit) || !Number.isSafeInteger(Number(fields.limit))))
        return 'Укажите целое число больше нуля или оставьте лимит пустым.';
    if ([fields.tag, fields.path, fields.description].some((s) => /[\r\n]|\{\{/.test(s) || s.trimEnd().endsWith('\\')))
        return 'Введите обычный текст без переноса строки, шаблонов и обратной косой черты в конце.';
    for (const path of fields.filePaths) {
        const error = filePathError(path);
        if (error) return error;
    }
    return '';
}

// Query expands placeholders and presets in its constructor. Inspect all three
// sources before constructing it, even when JavaScript is enabled in Tasks.
export function canPreview(source: string, file?: OptionalTasksFile) {
    return [source, GlobalQuery.getInstance().get(), new QueryFileDefaults().source(file)].every((text) =>
        text.split('\n').every((raw) => {
            const line = raw.trim();
            if (line === dynamicFileFilter) return !!file?.path;
            if (line.includes('{{') || line.endsWith('\\')) return false;
            return (
                !line ||
                line.startsWith('#') ||
                !!instruction(line) ||
                /^(?:hide|show) [a-z ]+$/i.test(line) ||
                /^(?:ignore global query|explain|short mode|full mode)$/i.test(line) ||
                /^(?:description|path|tags?) does not include .+$/i.test(line)
            );
        }),
    );
}

export function querySample(tasks: Task[], source: string, file?: OptionalTasksFile) {
    if (!canPreview(source, file)) return;
    const query = getQueryForQueryRenderer(source, GlobalQuery.getInstance(), file);
    if (query.error) throw new Error(query.error);
    return sampleQuery(query, tasks);
}

export interface QueryBlock {
    start: number;
    end: number;
    source: string;
    prefix: string;
}

/** Leave original line endings and text on both sides of the block byte-for-byte intact. */
export function replaceBlockBody(original: string, block: QueryBlock, query: string) {
    if (query === block.source) return original;
    let start = 0,
        end = 0;
    for (let i = 0; i < block.end; i++) {
        end = original.indexOf('\n', end) + 1;
        if (!end) throw new Error('Не удалось найти границы запроса.');
        if (i === block.start) start = end;
    }
    const eol = original[start - 2] === '\r' ? '\r\n' : '\n';
    const body = queryMarkdown(query, block).replace(/\n/g, eol);
    return original.slice(0, start) + body + eol + original.slice(end);
}

/** Skip other fenced snippets, including examples containing inner Tasks fences. */
export function locateBlock(lines: string[], cursor: number): QueryBlock | undefined {
    let index = 0;
    if (lines[0]?.trim() === '---') {
        index = 1;
        while (index < lines.length && !/^(?:---|\.\.\.)\s*$/.test(lines[index])) index++;
        if (cursor <= index) throw new Error('Поставьте курсор под свойствами заметки.');
        index++;
    }
    for (; index <= cursor && index < lines.length; index++) {
        const match = /^((?: {0,3}> ?)* {0,3})(`{3,}|~{3,})(.*)$/.exec(lines[index]);
        if (!match) continue;
        const [, prefix, fence, kind] = match;
        const closes = new RegExp('^' + fence[0] + '{' + fence.length + ',}\\s*$');
        const start = index;
        while (++index < lines.length) {
            if (lines[index].startsWith(prefix) && closes.test(lines[index].slice(prefix.length))) break;
        }
        if (index < cursor) continue;
        if (kind.trim().toLowerCase() !== 'tasks' || index >= lines.length)
            throw new Error('Поставьте курсор вне блока кода или в закрытом блоке Tasks.');
        const contents = lines.slice(start + 1, index);
        if (contents.some((line) => line.trim() && !line.startsWith(prefix)))
            throw new Error('У строк этого блока разные отступы. Проверьте Markdown.');
        return { start, end: index, prefix, source: contents.map((line) => line.slice(prefix.length)).join('\n') };
    }
    return undefined;
}

export function queryMarkdown(source: string, block?: QueryBlock) {
    if (block)
        return source
            .split('\n')
            .map((line) => block.prefix + line)
            .join('\n');
    return '```tasks\n' + source + '\n```';
}

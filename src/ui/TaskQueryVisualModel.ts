import { continueLines } from '../Query/Scanner';
import {
    type Field,
    type Fields,
    dynamicFileFilter,
    emptyFields,
    readQuery,
    upcomingDue,
    upcomingLabel,
} from './TaskQueryBuilderModel';

export type VisualNode =
    | { kind: 'rule'; field: string; operator: string; value: string; end: string; sourceId?: number }
    | { kind: 'group'; mode: 'all' | 'any' | 'none'; children: VisualNode[]; sourceId?: number };

export type VisualInput = 'none' | 'text' | 'date' | 'range' | 'number' | 'choice';
export interface VisualFieldOperator {
    readonly id: string;
    readonly label: string;
    readonly input: VisualInput;
    readonly choices?: readonly (readonly [string, string])[];
}
export interface VisualField {
    readonly label: string;
    readonly operators: readonly VisualFieldOperator[];
}

const priorityChoices = [
    ['highest', 'Наивысший'],
    ['high', 'Высокий'],
    ['medium', 'Средний'],
    ['low', 'Низкий'],
    ['lowest', 'Самый низкий'],
    ['none', 'Без приоритета'],
] as const;
const statusChoices = [
    ['not done', 'Невыполненные'],
    ['done', 'Выполненные'],
] as const;
const statusTypeChoices = [
    ['TODO', 'К выполнению'],
    ['IN_PROGRESS', 'В работе'],
    ['ON_HOLD', 'Приостановленные'],
    ['DONE', 'Выполненные'],
    ['CANCELLED', 'Отменённые'],
    ['NON_TASK', 'Не задача'],
] as const;
const boolChoices = [
    ['true', 'Да'],
    ['false', 'Нет'],
] as const;

const dateOperators = [
    { id: 'on', label: 'В этот день', input: 'date' },
    { id: 'before', label: 'Раньше даты', input: 'date' },
    { id: 'after', label: 'Позже даты', input: 'date' },
    { id: 'on-or-before', label: 'Не позднее даты', input: 'date' },
    { id: 'on-or-after', label: 'Начиная с даты', input: 'date' },
    { id: 'between', label: 'Между датами', input: 'range' },
    { id: 'today', label: 'Сегодня', input: 'none' },
    { id: 'tomorrow', label: 'Завтра', input: 'none' },
    { id: 'yesterday', label: 'Вчера', input: 'none' },
    { id: 'this-week', label: 'На этой неделе (пн–вс)', input: 'none' },
    { id: 'next-week', label: 'На следующей неделе (пн–вс)', input: 'none' },
    { id: 'before-today', label: 'До сегодняшнего дня', input: 'none' },
    { id: 'before-tomorrow', label: 'До конца сегодняшнего дня', input: 'none' },
    { id: 'within-next-days', label: 'Не позднее N дней (включая просроченные)', input: 'number' },
    { id: 'no-date', label: 'Без даты', input: 'none' },
    { id: 'has-date', label: 'С датой', input: 'none' },
] as const satisfies readonly VisualFieldOperator[];

const textOperators = [
    { id: 'includes', label: 'Содержит текст', input: 'text' },
    { id: 'excludes', label: 'Не содержит текст', input: 'text' },
] as const satisfies readonly VisualFieldOperator[];

export const visualFields: Record<string, VisualField> = {
    status: {
        label: 'Статус',
        operators: [{ id: 'is', label: 'Состояние', input: 'choice', choices: statusChoices }],
    },
    statusType: {
        label: 'Тип статуса',
        operators: [
            { id: 'is', label: 'Равно', input: 'choice', choices: statusTypeChoices },
            { id: 'is-not', label: 'Не равно', input: 'choice', choices: statusTypeChoices },
        ],
    },
    priority: {
        label: 'Приоритет',
        operators: [
            { id: 'is', label: 'Равно', input: 'choice', choices: priorityChoices },
            { id: 'is-not', label: 'Не равно', input: 'choice', choices: priorityChoices },
            { id: 'above', label: 'Выше', input: 'choice', choices: priorityChoices },
            { id: 'below', label: 'Ниже', input: 'choice', choices: priorityChoices },
        ],
    },
    due: {
        label: 'Срок',
        operators: [...dateOperators, { id: 'next-seven-days', label: upcomingLabel, input: 'none' }],
    },
    scheduled: { label: 'Запланировано', operators: dateOperators },
    start: { label: 'Начало', operators: dateOperators },
    created: { label: 'Создано', operators: dateOperators },
    done: { label: 'Дата выполнения', operators: dateOperators },
    cancelled: { label: 'Дата отмены', operators: dateOperators },
    happens: { label: 'Любая плановая дата', operators: dateOperators },
    description: { label: 'Описание', operators: textOperators },
    path: { label: 'Путь к файлу', operators: textOperators },
    filename: { label: 'Имя файла', operators: textOperators },
    heading: { label: 'Заголовок', operators: textOperators },
    folder: {
        label: 'Папка',
        operators: [
            ...textOperators,
            { id: 'is', label: 'Точная папка', input: 'text' },
            { id: 'contains-children', label: 'Папка и вложенные', input: 'text' },
        ],
    },
    tag: {
        label: 'Тег',
        operators: [
            { id: 'contains', label: 'Содержит тег', input: 'text' },
            { id: 'exact', label: 'Ровно этот тег', input: 'text' },
            { id: 'with-descendants', label: 'Тег и дочерние', input: 'text' },
        ],
    },
    dependsOn: {
        label: 'Зависимость',
        operators: [
            { id: 'has', label: 'Есть зависимости', input: 'none' },
            { id: 'none', label: 'Без зависимостей', input: 'none' },
        ],
    },
    blocking: {
        label: 'Блокировки',
        operators: [
            {
                id: 'is',
                label: 'Состояние',
                input: 'choice',
                choices: [
                    ['is blocking', 'Блокирует другие задачи'],
                    ['is not blocking', 'Не блокирует другие задачи'],
                    ['is blocked', 'Заблокирована'],
                    ['is not blocked', 'Не заблокирована'],
                ] as const,
            },
        ],
    },
    recurring: {
        label: 'Повторение',
        operators: [{ id: 'is', label: 'Повторяется', input: 'choice', choices: boolChoices }],
    },
} as const;

interface VisualStatementSlot {
    start: number;
    end: number;
    node: VisualNode;
}

interface ParsedVisualSource {
    slots: VisualStatementSlot[];
    lines: string[];
    values: Fields;
    custom: number;
    locked: Set<Field>;
}

const dateInstructionNames: Record<string, string> = {
    due: 'due',
    scheduled: 'scheduled',
    start: 'starts',
    created: 'created',
    done: 'done',
    cancelled: 'cancelled',
    happens: 'happens',
};
const dateNameToField = Object.fromEntries(
    Object.entries(dateInstructionNames).map(([field, instruction]) => [instruction, field]),
) as Record<string, string>;
const textInstructionNames: Record<string, string> = {
    description: 'description',
    path: 'path',
    filename: 'filename',
    heading: 'heading',
    folder: 'folder',
};
const textNameToField = Object.fromEntries(
    Object.entries(textInstructionNames).map(([field, instruction]) => [instruction, field]),
) as Record<string, string>;

function operatorFor(field: string, operator: string): VisualFieldOperator | undefined {
    const definition = visualFields[field];
    return definition?.operators.find((option) => option.id === operator);
}

export function createVisualRule(field?: string): Extract<VisualNode, { kind: 'rule' }> {
    const selectedField = field ?? 'status';
    const definition = visualFields[selectedField];
    return {
        kind: 'rule',
        field: selectedField,
        operator: definition?.operators[0]?.id ?? '',
        value: '',
        end: '',
    };
}

function validDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00.000Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const unsupportedValueCharacters = /[\r\n\0\u2028\u2029]/;

function validateRule(rule: Extract<VisualNode, { kind: 'rule' }>): string {
    if (!rule.field) return 'Выберите, по какому свойству задачи искать.';
    const option = operatorFor(rule.field, rule.operator);
    if (!option) return 'Выберите, как проверять это свойство.';
    if (typeof rule.value !== 'string' || typeof rule.end !== 'string') return 'Проверьте значения условия.';
    if (unsupportedValueCharacters.test(rule.value) || unsupportedValueCharacters.test(rule.end))
        return 'Введите значение в одну строку.';
    switch (option.input) {
        case 'none':
            return '';
        case 'choice':
            return option.choices?.some(([value]) => value === rule.value) ? '' : 'Выберите значение из списка.';
        case 'date':
            return validDate(rule.value) ? '' : 'Укажите дату.';
        case 'range':
            if (!validDate(rule.value) || !validDate(rule.end)) return 'Укажите начало и конец периода.';
            return rule.value <= rule.end ? '' : 'Начальная дата должна быть не позже конечной.';
        case 'number':
            return /^[1-9]\d*$/.test(rule.value) &&
                Number.isSafeInteger(Number(rule.value)) &&
                Number(rule.value) <= 36500
                ? ''
                : 'Укажите целое число от 1 до 36500.';
        case 'text':
            return rule.value.trim() ? '' : 'Введите значение условия.';
    }
}

export function validateVisualConditions(nodes: VisualNode[]): string {
    if (!Array.isArray(nodes)) return 'Проверьте список условий.';
    let nodeCount = 0;
    const visit = (node: VisualNode, depth: number): string => {
        nodeCount++;
        if (nodeCount > 500) return 'В запросе слишком много условий.';
        if (depth > 40) return 'Слишком много уровней вложенности.';
        if (!node || typeof node !== 'object') return 'Проверьте структуру условия.';
        if (node.kind === 'rule') return validateRule(node);
        if (node.kind !== 'group' || !['all', 'any', 'none'].includes(node.mode) || !Array.isArray(node.children))
            return 'Проверьте логическую группу.';
        if (node.children.length === 0) return 'Добавьте условие в пустую группу или удалите её.';
        for (const child of node.children) {
            const error = visit(child, depth + 1);
            if (error) return error;
        }
        return '';
    };
    for (const node of nodes) {
        const error = visit(node, 0);
        if (error) return error;
    }
    return '';
}

function escapeRegexLiteral(value: string): string {
    let output = '';
    for (let index = 0; index < value.length; index++) {
        const character = value[index];
        const code = value.charCodeAt(index);
        if ('()[]{}"`'.includes(character)) {
            output += '\\u' + code.toString(16).padStart(4, '0');
        } else if (character === '/') {
            output += '\\/';
        } else if ('\\^$.*+?|'.includes(character)) {
            output += '\\' + character;
        } else {
            output += character;
        }
    }
    return output;
}

function decodeRegexLiteral(pattern: string): string | undefined {
    let output = '';
    for (let index = 0; index < pattern.length; index++) {
        const character = pattern[index];
        if (character !== '\\') {
            output += character;
            continue;
        }
        const unicode = /^u([\da-f]{4})/i.exec(pattern.slice(index + 1));
        if (unicode) {
            output += String.fromCharCode(parseInt(unicode[1], 16));
            index += unicode[0].length;
            continue;
        }
        const escaped = pattern[index + 1];
        if (!escaped || !'\\^$.*+?|/()[]{}'.includes(escaped)) return;
        output += escaped;
        index++;
    }
    return escapeRegexLiteral(output) === pattern ? output : undefined;
}

function safeText(value: string) {
    return !unsupportedValueCharacters.test(value) && !value.includes('{{');
}

function safeLiteralText(value: string) {
    return !unsupportedValueCharacters.test(value);
}

function dateLine(field: string, operator: string, value: string): string {
    const name = dateInstructionNames[field];
    switch (operator) {
        case 'on':
        case 'before':
        case 'after':
            return `${name} ${operator} ${value}`;
        case 'on-or-before':
            return `${name} on or before ${value}`;
        case 'on-or-after':
            return `${name} on or after ${value}`;
        case 'today':
        case 'tomorrow':
        case 'yesterday':
        case 'this-week':
        case 'next-week':
        case 'before-today':
        case 'before-tomorrow':
            return `${name} ${operator.replace('-', ' ')}`;
        case 'within-next-days':
            return `${name} on or before in ${value} days`;
        case 'next-seven-days':
            return upcomingDue;
        case 'no-date':
            return `no ${field} date`;
        case 'has-date':
            return `has ${field} date`;
        default:
            return '';
    }
}

function serializeRule(rule: Extract<VisualNode, { kind: 'rule' }>): string {
    const { field, operator, value } = rule;
    if (field === 'status') return value;
    if (field === 'statusType') return `status.type ${operator === 'is-not' ? 'is not' : 'is'} ${value}`;
    if (field === 'priority') {
        if (operator === 'is') return `priority is ${value}`;
        if (operator === 'is-not') return `priority not ${value}`;
        return `priority ${operator} ${value}`;
    }
    if (field in dateInstructionNames) {
        if (operator === 'between') {
            return `(${dateLine(field, 'on-or-after', value)}) AND (${dateLine(field, 'on-or-before', rule.end)})`;
        }
        return dateLine(field, operator, value);
    }
    if (field in textInstructionNames) {
        const name = textInstructionNames[field];
        const pattern = escapeRegexLiteral(value);
        if (field === 'folder' && operator === 'is') {
            const folder = value.replace(/^\/+|\/+$/g, '');
            return 'folder regex matches /^' + escapeRegexLiteral(folder + '/') + '$/i';
        }
        if (field === 'folder' && operator === 'contains-children') {
            const folder = value.replace(/^\/+|\/+$/g, '');
            return `folder regex matches /^${escapeRegexLiteral(folder + '/')}/i`;
        }
        const negated = operator === 'excludes';
        return `${name} regex ${negated ? 'does not match' : 'matches'} /${pattern}/i`;
    }
    if (field === 'tag') {
        const tag = value.startsWith('#') ? value : '#' + value;
        const escaped = escapeRegexLiteral(tag);
        const pattern =
            operator === 'exact' ? `^${escaped}$` : operator === 'with-descendants' ? `^${escaped}(?:\\/|$)` : escaped;
        return `tags regex matches /${pattern}/i`;
    }
    if (field === 'dependsOn') return operator === 'has' ? 'has depends on' : 'no depends on';
    if (field === 'blocking') return value;
    if (field === 'recurring') return value === 'true' ? 'is recurring' : 'is not recurring';
    return '';
}

function wrapLongBooleanInstruction(instruction: string, maxLength = 110): string {
    if (instruction.length <= maxLength) return instruction;
    const lines: string[] = [];
    let remaining = instruction;
    while (remaining.length > maxLength) {
        const matches = [...remaining.slice(0, maxLength).matchAll(/\) (AND|OR) \(/g)];
        const match = matches[matches.length - 1];
        if (!match || match.index === undefined) break;
        const breakAt = match.index + 2 + match[1].length;
        lines.push(remaining.slice(0, breakAt) + ' \\');
        remaining = remaining.slice(breakAt + 1);
    }
    if (!lines.length) return instruction;
    lines.push(remaining);
    return lines.join('\n  ');
}

function serializeNode(node: VisualNode): string {
    return wrapLongBooleanInstruction(serializeNodeExpression(node));
}

function serializeNodeExpression(node: VisualNode): string {
    if (node.kind === 'rule') {
        return `(${serializeRule(node)})`;
    }
    const children = node.children.map(serializeNodeExpression);
    const operator = node.mode === 'none' || node.mode === 'any' ? ' OR ' : ' AND ';
    const expression = children.join(operator);
    return node.mode === 'none' ? `NOT (${expression})` : `(${expression})`;
}

function splitTopLevel(expression: string, operator: 'AND' | 'OR'): string[] {
    const output: string[] = [];
    const stack: string[] = [];
    const closes: Record<string, string> = { ')': '(', ']': '[' };
    const pattern = new RegExp(`^\\s+${operator}\\s+`);
    let segmentStart = 0;
    for (let index = 0; index < expression.length; index++) {
        const character = expression[index];
        if (character === '(' || character === '[') {
            stack.push(character);
            continue;
        }
        if (character === ')' || character === ']') {
            if (stack.pop() !== closes[character]) return [];
            continue;
        }
        if (stack.length) continue;
        const match = pattern.exec(expression.slice(index));
        if (!match) continue;
        output.push(expression.slice(segmentStart, index).trim());
        index += match[0].length - 1;
        segmentStart = index + 1;
    }
    if (stack.length) return [];
    output.push(expression.slice(segmentStart).trim());
    return output.length > 1 && output.every(Boolean) ? output : [];
}

function unwrapDelimited(expression: string): string | undefined {
    const open = expression[0];
    const close = open === '(' ? ')' : open === '[' ? ']' : undefined;
    if (!close || expression[expression.length - 1] !== close) return;
    const stack: string[] = [];
    for (let index = 0; index < expression.length; index++) {
        const character = expression[index];
        if (character === '(' || character === '[') stack.push(character);
        else if (character === ')' || character === ']') {
            const expected = character === ')' ? '(' : '[';
            if (stack.pop() !== expected) return;
            if (stack.length === 0 && index !== expression.length - 1) return;
        }
    }
    return stack.length === 0 ? expression.slice(1, -1).trim() : undefined;
}

function parseBooleanExpression(expression: string): VisualNode | undefined {
    const trimmed = expression.trim();
    if (!trimmed || trimmed.includes('{{') || trimmed.includes('}}')) return;
    const outer = unwrapDelimited(trimmed);
    if (outer !== undefined) return parseBooleanExpression(outer);
    const simpleRule = parseVisualRuleInstruction(trimmed);
    if (simpleRule) return simpleRule;
    const orParts = splitTopLevel(trimmed, 'OR');
    if (orParts.length) {
        const children = orParts.map(parseBooleanExpression);
        if (children.some((child) => !child)) return;
        return { kind: 'group', mode: 'any', children: children as VisualNode[] };
    }
    const andParts = splitTopLevel(trimmed, 'AND');
    if (andParts.length) {
        const children = andParts.map(parseBooleanExpression);
        if (children.some((child) => !child)) return;
        return collapseDateRange({ kind: 'group', mode: 'all', children: children as VisualNode[] });
    }
    const withoutNot = /^NOT\s+(.+)$/i.exec(trimmed);
    if (withoutNot) {
        const child = parseBooleanExpression(withoutNot[1]);
        return child ? { kind: 'group', mode: 'none', children: [child] } : undefined;
    }
    return parseVisualRuleInstruction(trimmed);
}

function collapseDateRange(node: VisualNode): VisualNode {
    if (node.kind !== 'group' || node.mode !== 'all' || node.children.length !== 2) return node;
    const [first, second] = node.children;
    if (first.kind !== 'rule' || second.kind !== 'rule' || first.field !== second.field) return node;
    if (
        first.operator === 'on-or-after' &&
        second.operator === 'on-or-before' &&
        validDate(first.value) &&
        validDate(second.value) &&
        first.value <= second.value
    )
        return { kind: 'rule', field: first.field, operator: 'between', value: first.value, end: second.value };
    if (
        first.operator === 'on-or-before' &&
        second.operator === 'on-or-after' &&
        validDate(first.value) &&
        validDate(second.value) &&
        second.value <= first.value
    )
        return { kind: 'rule', field: first.field, operator: 'between', value: second.value, end: first.value };
    return node;
}

function parseVisualRuleInstruction(instruction: string): VisualNode | undefined {
    const line = instruction.trim();
    if (!line || line.includes('{{') || line.includes('}}') || unsupportedValueCharacters.test(line)) return;
    const rule = (field: string, operator: string, value = '', end = ''): VisualNode => ({
        kind: 'rule',
        field,
        operator,
        value,
        end,
    });
    const lower = line.toLowerCase();
    if (lower === 'done' || lower === 'not done') return rule('status', 'is', lower);
    if (lower === upcomingDue) return rule('due', 'next-seven-days');

    const priority = /^priority\s+(?:(is|not|above|below)\s+)?(lowest|low|none|medium|high|highest)$/i.exec(line);
    if (priority) {
        const operator = (priority[1] ?? 'is').toLowerCase();
        return rule('priority', operator === 'not' ? 'is-not' : operator, priority[2].toLowerCase());
    }
    const statusType = /^status\.type\s+(is|is not)\s+(TODO|IN_PROGRESS|ON_HOLD|DONE|CANCELLED|NON_TASK)$/i.exec(line);
    if (statusType)
        return rule(
            'statusType',
            statusType[1].toLowerCase() === 'is not' ? 'is-not' : 'is',
            statusType[2].toUpperCase(),
        );

    const dependency = /^(has|no) depends on$/i.exec(line);
    if (dependency) return rule('dependsOn', dependency[1].toLowerCase() === 'has' ? 'has' : 'none');
    if (/^is (?:not )?(?:blocking|blocked)$/i.test(line)) return rule('blocking', 'is', lower);
    if (lower === 'is recurring' || lower === 'is not recurring')
        return rule('recurring', 'is', lower === 'is recurring' ? 'true' : 'false');

    const dateMissing = /^(has|no) (due|scheduled|start|created|done|cancelled|happens) date$/i.exec(line);
    if (dateMissing)
        return rule(dateMissing[2].toLowerCase(), dateMissing[1].toLowerCase() === 'has' ? 'has-date' : 'no-date');
    const dateRelative =
        /^(due|scheduled|starts|created|done|cancelled|happens) (today|tomorrow|yesterday|this week|next week|before today|before tomorrow|on or before in ([1-9]\d*) days)$/i.exec(
            line,
        );
    if (dateRelative) {
        const field = dateNameToField[dateRelative[1].toLowerCase()];
        if (!field) return;
        const keyword = dateRelative[2].toLowerCase();
        const operator = keyword.startsWith('on or before') ? 'within-next-days' : keyword.replace(' ', '-');
        const value = operator === 'within-next-days' ? dateRelative[3] : '';
        return rule(field, operator, value);
    }
    const dateFixed =
        /^(due|scheduled|starts|created|done|cancelled|happens) (on or before|on or after|before|after|on) (\d{4}-\d{2}-\d{2})$/i.exec(
            line,
        );
    if (dateFixed) {
        const field = dateNameToField[dateFixed[1].toLowerCase()];
        const operator = dateFixed[2].toLowerCase().replace(/ /g, '-');
        return field && validDate(dateFixed[3]) ? rule(field, operator, dateFixed[3]) : undefined;
    }
    const dateSimple = /^(due|scheduled|starts|created|done|cancelled|happens) (\d{4}-\d{2}-\d{2})$/i.exec(line);
    if (dateSimple) {
        const field = dateNameToField[dateSimple[1].toLowerCase()];
        return field && validDate(dateSimple[2]) ? rule(field, 'on', dateSimple[2]) : undefined;
    }

    const tagRegex = /^tags? regex matches \/(.*)\/(i?)$/i.exec(line);
    if (tagRegex && !/^tags? regex does not match\b/i.test(line)) {
        const pattern = tagRegex[1];
        for (const operator of ['exact', 'with-descendants', 'contains']) {
            const candidate =
                operator === 'exact'
                    ? /^\^#(.*)\$$/.exec(pattern)
                    : operator === 'with-descendants'
                      ? /^\^#(.*)\(\?:\\\/\|\$\)$/.exec(pattern)
                      : /^(?!\^#).*$/.exec(pattern);
            if (!candidate) continue;
            const literal = operator === 'contains' ? pattern : candidate[1];
            const decoded = decodeRegexLiteral(literal);
            const value = decoded === undefined ? undefined : operator === 'contains' ? decoded : '#' + decoded;
            if (value !== undefined && value.startsWith('#') && safeLiteralText(value.slice(1)))
                return rule('tag', operator, value);
        }
    }
    const textRegex = /^(description|path|filename|heading|folder) regex (matches|does not match) \/(.*)\/(i?)$/i.exec(
        line,
    );
    if (textRegex) {
        const field = textNameToField[textRegex[1].toLowerCase()];
        const operator = textRegex[2].toLowerCase() === 'does not match' ? 'excludes' : 'includes';
        const pattern = textRegex[3];
        const decoded = decodeRegexLiteral(pattern);
        if (field && decoded !== undefined && safeLiteralText(decoded)) return rule(field, operator, decoded);
        if (field === 'folder') {
            const exact = /^\^(.*)\$$/.exec(pattern);
            const descendants = /^\^(.*)\\\/$/.exec(pattern);
            const part = exact?.[1] ?? descendants?.[1];
            const decodedFolder = part === undefined ? undefined : decodeRegexLiteral(part);
            if (decodedFolder !== undefined && safeLiteralText(decodedFolder))
                return rule('folder', exact ? 'is' : 'contains-children', decodedFolder);
        }
    }

    const plainText = /^(description|path|filename|heading|folder) (includes|does not include) (.+)$/i.exec(line);
    if (plainText && safeText(plainText[3])) {
        const field = textNameToField[plainText[1].toLowerCase()];
        return field
            ? rule(field, plainText[2].toLowerCase() === 'includes' ? 'includes' : 'excludes', plainText[3])
            : undefined;
    }
    const plainTag = /^tags? (includes?|does not include) (.+)$/i.exec(line);
    if (plainTag && safeText(plainTag[2])) {
        if (plainTag[1].toLowerCase().startsWith('does')) return;
        return rule('tag', 'contains', plainTag[2]);
    }
    return;
}

function baseFieldInstruction(line: string) {
    const parsed = readQuery(line);
    if (parsed.custom !== 0 || parsed.locked.size !== 0) return false;
    return (Object.keys(emptyFields) as Field[]).some((key) => {
        const value = parsed.values[key];
        const empty = emptyFields[key];
        return Array.isArray(value) ? value.length > 0 : value !== empty;
    });
}

function isBooleanCandidate(line: string) {
    return /^(?:NOT\s+)?[([]/i.test(line.trim());
}

function parseInstruction(line: string): VisualNode | undefined {
    if (isBooleanCandidate(line)) return parseBooleanExpression(line);
    return parseVisualRuleInstruction(line);
}

function statementSlots(source: string): VisualStatementSlot[] {
    const lines = source.split('\n');
    const lineOffsets: number[] = [];
    let offset = 0;
    for (const line of lines) {
        lineOffsets.push(offset);
        offset += line.length + 1;
    }
    const slots: VisualStatementSlot[] = [];
    let searchOffset = 0;
    for (const statement of continueLines(source)) {
        const raw = statement.rawInstruction;
        const startOffset = source.indexOf(raw, searchOffset);
        if (startOffset < 0) continue;
        searchOffset = startOffset + raw.length;
        const endOffset = Math.max(startOffset, startOffset + raw.length - 1);
        const start = findLineIndex(lineOffsets, startOffset);
        const end = findLineIndex(lineOffsets, endOffset);
        const line = statement.anyContinuationLinesRemoved.trim();
        if (!line || line.startsWith('#')) continue;
        if (!isBooleanCandidate(line) && baseFieldInstruction(line)) continue;
        if (!isVisualInstruction(line)) continue;
        const node = parseInstruction(line);
        if (node) slots.push({ start, end, node });
    }
    return slots;
}

function findLineIndex(offsets: number[], offset: number) {
    let low = 0;
    let high = offsets.length - 1;
    while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        if (offsets[middle] <= offset) low = middle + 1;
        else high = middle - 1;
    }
    return Math.max(0, high);
}

function isOneSafeInstruction(line: string) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return true;
    if (trimmed === dynamicFileFilter) return true;
    if (trimmed.includes('{{') || trimmed.includes('}}')) return false;
    if (baseFieldInstruction(trimmed)) return true;
    if (/^(?:ignore global query|explain|short mode|full mode)$/i.test(trimmed)) return true;
    if (/^(?:hide|show) [a-z ]+$/i.test(trimmed)) return true;
    if (/^limit groups to [1-9]\d*(?: tasks?)?$/i.test(trimmed)) return true;
    return !!parseInstruction(trimmed);
}

/** Return true only for editor-generated or otherwise unambiguous, non-executable Tasks instructions. */
export function isVisualInstruction(line: string): boolean {
    if (!line.trim() || line.trimStart().startsWith('#')) return true;
    const statements = continueLines(line);
    return statements.length === 1 && isOneSafeInstruction(statements[0].anyContinuationLinesRemoved);
}

function countCustom(slots: VisualStatementSlot[], baseCustom: number) {
    return Math.max(0, baseCustom - slots.length);
}

function cloneNode(node: VisualNode): VisualNode {
    return node.kind === 'rule' ? { ...node } : { ...node, children: node.children.map(cloneNode) };
}

function sameNodes(left: VisualNode[], right: VisualNode[]) {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
        if (JSON.stringify(left[index]) !== JSON.stringify(right[index])) return false;
    }
    return true;
}

function oneTrailingContinuation(line: string) {
    const value = line.endsWith('\r') ? line.slice(0, -1) : line;
    return value.endsWith('\\') && !value.endsWith('\\\\');
}

function replacementLines(query: string, lines: string[], slot: VisualStatementSlot) {
    const prefix = /^[\t ]*/.exec(lines[slot.start] ?? '')?.[0] ?? '';
    const usesCarriageReturn = (lines[slot.start] ?? '').endsWith('\r');
    const output = query.split('\n');
    return output.map((line, index) => {
        const continued = index > 0 ? prefix + '  ' : prefix;
        const shouldEndWithCarriageReturn =
            index < output.length - 1 ? usesCarriageReturn : (lines[slot.end] ?? '').endsWith('\r');
        return continued + line + (shouldEndWithCarriageReturn ? '\r' : '');
    });
}

function insertionPosition(lines: string[], slots: VisualStatementSlot[]) {
    if (slots.length) return slots[slots.length - 1].end + 1;
    let position = lines.length;
    if (position > 0 && lines[position - 1] === '') position--;
    if (position > 0 && oneTrailingContinuation(lines[position - 1])) position--;
    return position;
}

function newNodeLines(query: string, lines: string[], position: number) {
    const output = query.split('\n');
    const styleLine = lines[Math.max(0, position - 1)] ?? lines[position] ?? '';
    const prefix = /^[\t ]*/.exec(styleLine)?.[0] ?? '';
    const usesCarriageReturn = styleLine.endsWith('\r');
    const followedByExistingLine = position < lines.length;
    return output.map((line, index) => {
        const continued = index > 0 ? prefix + '  ' : prefix;
        const needsCarriageReturn = index < output.length - 1 || followedByExistingLine;
        return continued + line + (needsCarriageReturn && usesCarriageReturn ? '\r' : '');
    });
}

function replaceVisualNodes(source: string, slots: VisualStatementSlot[], nodes: VisualNode[]): string {
    const validation = validateVisualConditions(nodes);
    if (validation) throw new Error(validation);
    const lines = source.split('\n');
    const slotById = new Map(slots.map((slot) => [slot.node.sourceId, slot]));
    const desiredById = new Map<number, VisualNode>();
    const additions: { node: VisualNode; index: number }[] = [];
    for (const [index, node] of nodes.entries()) {
        const slot = node.sourceId === undefined ? undefined : slotById.get(node.sourceId);
        if (slot && node.sourceId !== undefined) desiredById.set(node.sourceId, node);
        else additions.push({ node, index });
    }

    const insertions = new Map<number, VisualNode[]>();
    for (const addition of additions) {
        const previous = nodes
            .slice(0, addition.index)
            .reverse()
            .find((node) => node.sourceId !== undefined && slotById.has(node.sourceId));
        const next = nodes
            .slice(addition.index + 1)
            .find((node) => node.sourceId !== undefined && slotById.has(node.sourceId));
        const anchor =
            next?.sourceId !== undefined
                ? slotById.get(next.sourceId)!.start
                : previous?.sourceId !== undefined
                  ? slotById.get(previous.sourceId)!.end + 1
                  : insertionPosition(lines, slots);
        const group = insertions.get(anchor) ?? [];
        group.push(addition.node);
        insertions.set(anchor, group);
    }

    const slotAtStart = new Map(slots.map((slot) => [slot.start, slot]));
    const output: string[] = [];
    let index = 0;
    while (index <= lines.length) {
        const atPosition = insertions.get(index);
        if (atPosition) {
            const serialized = atPosition.map(serializeNode).join('\n');
            output.push(...newNodeLines(serialized, lines, index));
        }
        if (index === lines.length) break;
        const slot = slotAtStart.get(index);
        if (!slot) {
            output.push(lines[index]);
            index++;
            continue;
        }
        const desired = slot.node.sourceId === undefined ? undefined : desiredById.get(slot.node.sourceId);
        if (desired) {
            if (JSON.stringify(desired) === JSON.stringify(slot.node))
                output.push(...lines.slice(slot.start, slot.end + 1));
            else output.push(...replacementLines(serializeNode(desired), lines, slot));
        }
        index = slot.end + 1;
    }
    return output.join('\n');
}

function parseSource(source: string): ParsedVisualSource {
    const base = readQuery(source);
    const slots = statementSlots(source);
    const identifiedSlots = slots.map((slot, index) => ({
        ...slot,
        node: { ...slot.node, sourceId: index },
    }));
    return {
        slots: identifiedSlots,
        lines: source.split('\n'),
        values: base.values,
        custom: countCustom(identifiedSlots, base.custom),
        locked: base.locked,
    };
}

export function readVisualQuery(source: string) {
    const parsed = parseSource(source);
    const conditions = parsed.slots.map(({ node }) => node);
    const originalConditions = conditions.map(cloneNode);
    return {
        values: parsed.values,
        custom: parsed.custom,
        locked: parsed.locked,
        conditions,
        write(fields: Fields, nodes: VisualNode[]) {
            const afterFields = readQuery(source).write(fields);
            if (sameNodes(nodes, originalConditions)) return afterFields;
            const updated = parseSource(afterFields);
            return replaceVisualNodes(afterFields, updated.slots, nodes);
        },
    };
}

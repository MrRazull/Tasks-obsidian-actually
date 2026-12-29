import { DateParser, nextSevenDays } from '../DateTime/DateParser';
import { calendarValue, upcomingDue } from './TaskQueryBuilderModel';
import { type VisualNode, visualFields } from './TaskQueryVisualModel';

const displayDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function formatQueryWeek(period: 'this week' | 'next week' | typeof nextSevenDays) {
    const { start, end } = DateParser.parseDateRange(period);
    const first = start.isSame(end, 'month') ? start.format('D') : displayDate.format(start.toDate());
    return first + '–' + displayDate.format(end.toDate()) + ' включительно';
}

export function describeGeneralDue(due: string, label: string) {
    if (due === 'due this week') return 'Срок ' + formatQueryWeek('this week');
    if (due === upcomingDue) return 'Срок ' + formatQueryWeek(nextSevenDays);
    const calendar = calendarValue(due);
    if (!calendar) return label;
    const date = window.moment(calendar.date, 'YYYY-MM-DD', true);
    if (!date.isValid()) return label;
    const day = displayDate.format(date.toDate());
    switch (calendar.mode) {
        case 'due on or before':
            return 'Срок не позднее ' + day;
        case 'due on or after':
            return 'Срок с ' + day + ' включительно';
        case 'due before':
            return 'Срок раньше ' + day;
        case 'due after':
            return 'Срок позже ' + day;
        default:
            return 'Срок ' + day;
    }
}

function describeRule(rule: Extract<VisualNode, { kind: 'rule' }>) {
    const field = visualFields[rule.field];
    const operator = field.operators.find((option) => option.id === rule.operator)!;
    const property = field.label.toLocaleLowerCase('ru');
    const operation = operator.label.toLocaleLowerCase('ru');
    const choice = operator.choices?.find(([value]) => value === rule.value)?.[1];
    if (rule.operator === 'this-week' || rule.operator === 'next-week') {
        return property + ' ' + formatQueryWeek(rule.operator === 'this-week' ? 'this week' : 'next week');
    }
    if (rule.operator === 'next-seven-days') return property + ' ' + formatQueryWeek(nextSevenDays);
    if (rule.field === 'tag' && rule.operator === 'exact') {
        const tag = rule.value.trim();
        return 'тег ' + (tag.startsWith('#') ? tag : '#' + tag);
    }
    if (rule.field === 'priority' && (rule.operator === 'above' || rule.operator === 'below')) {
        return 'приоритет ' + operation + ' уровня «' + choice + '»';
    }
    if (operator.input === 'none') return property + ' — ' + operation;
    if (operator.input === 'range') return property + ' с ' + rule.value + ' по ' + rule.end + ' включительно';
    return property + ' — ' + operation + ' «' + (choice ?? rule.value) + '»';
}

function describeNode(node: VisualNode): string {
    if (node.kind === 'rule') return describeRule(node);
    const children = node.children.map(describeNode);
    if (node.mode === 'none') return 'ни одно из (' + children.join(' или ') + ')';
    if (children.length === 1) return children[0];
    return '(' + children.join(node.mode === 'any' ? ' или ' : ' и ') + ')';
}

/** Render validated conditions without changing the saved query or the filter operators. */
export function describeVisualConditions(nodes: VisualNode[]) {
    const include: string[] = [];
    const exclude: string[] = [];
    for (const node of nodes) {
        if (node.kind === 'group' && node.mode === 'none') {
            exclude.push(...node.children.map(describeNode));
        } else {
            include.push(describeNode(node));
        }
    }
    return { include: include.join(' и '), exclude: exclude.join(' или ') };
}

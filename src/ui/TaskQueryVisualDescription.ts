import { DateParser } from '../DateTime/DateParser';
import { type VisualNode, visualFields } from './TaskQueryVisualModel';

const displayDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export function formatQueryWeek(period: 'this week' | 'next week') {
    const { start, end } = DateParser.parseDateRange(period);
    const first = start.isSame(end, 'month') ? start.format('D') : displayDate.format(start.toDate());
    return first + '–' + displayDate.format(end.toDate()) + ' включительно';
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

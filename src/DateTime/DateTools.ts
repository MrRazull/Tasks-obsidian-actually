import * as chrono from 'chrono-node';
import { TaskRegularExpressions } from '../Task/TaskRegularExpressions';
import type { DateInputOrder } from './DateInputOrder';

export function compareByDate(a: moment.Moment | null, b: moment.Moment | null): -1 | 0 | 1 {
    if (a !== null && b === null) {
        return -1;
    }
    if (a === null && b !== null) {
        return 1;
    }
    if (!(a !== null && b !== null)) {
        return 0;
    }

    if (a.isValid() && !b.isValid()) {
        return 1;
    } else if (!a.isValid() && b.isValid()) {
        return -1;
    }

    if (a.isAfter(b)) {
        return 1;
    } else if (a.isBefore(b)) {
        return -1;
    } else {
        return 0;
    }
}

/*
    MAINTENANCE NOTE on these Date functions:
        Repetitious date-related code in this file has been extracted
        out in to several parseTypedDateFor....() functions over time.

        There is some similarity between these functions, and also
        some subtle differences.

        Future refactoring to simplify them would be welcomed.

        When editing of Done date is introduced, the functions
        parseTypedDateForDisplayUsingFutureDate() and parseTypedDateForDisplay()
        may collapse in to a single case.
*/

/**
 * Parse and return the entered value for a date field.
 * @param fieldName
 * @param typedDate - what the user has entered, such as '2023-01-23' or 'tomorrow'
 * @param forwardDate
 * @returns the parsed date string. Includes "invalid" if {@code typedDate} was invalid.
 */
export interface TypedDateParseResult {
    date: moment.Moment | null;
    displayText: string;
    isValid: boolean;
}

/**
 * Resolve a typed date through one parser so preview and save can share the same result.
 * The reference date is captured when the editor opens, keeping relative dates stable.
 */
export function resolveTypedTaskDate(
    fieldName: 'created' | 'start' | 'scheduled' | 'due' | 'done' | 'cancelled',
    typedDate: string,
    forwardDate: boolean,
    dateInputOrder: DateInputOrder,
    referenceDate: Date,
): TypedDateParseResult {
    if (!typedDate.trim()) {
        return { date: null, displayText: `<i>no ${fieldName} date</i>`, isValid: true };
    }

    const parsed = parseDateWithOrder(typedDate, forwardDate, dateInputOrder, referenceDate);
    if (parsed !== null) {
        const date = window.moment(parsed);
        if (date.isValid()) {
            return {
                date,
                displayText: date.format(TaskRegularExpressions.dateFormat),
                isValid: true,
            };
        }
    }

    return { date: null, displayText: `<i>invalid ${fieldName} date</i>`, isValid: false };
}

function parseDateWithOrder(input: string, forwardDate: boolean, dateInputOrder: DateInputOrder, referenceDate: Date) {
    const preferredParser = dateInputOrder === 'day-first' ? chrono.en.GB : chrono.en;
    const otherOrderParser = dateInputOrder === 'day-first' ? chrono.en : chrono.en.GB;
    const options = { forwardDate };

    // Check numeric dates explicitly so the selected order decides when both interpretations are possible.
    // The exact date components are validated to reject chrono's rollover of impossible dates such as 31/02.
    const numericDate = input.match(/^\s*(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})\s*$/);
    if (numericDate) {
        const first = Number(numericDate[1]);
        const second = Number(numericDate[2]);
        const third = Number(numericDate[3]);
        const isYearFirst = numericDate[1].length === 4;
        const year = isYearFirst ? first : third;
        const preferredMonth = isYearFirst ? second : dateInputOrder === 'day-first' ? second : first;
        const preferredDay = isYearFirst ? third : dateInputOrder === 'day-first' ? first : second;
        const preferredDate = preferredParser.parseDate(input, referenceDate, options);
        const preferredYear =
            !isYearFirst && numericDate[3].length <= 2 ? (preferredDate?.getFullYear() ?? year) : year;
        if (matchesNumericDate(preferredDate, preferredYear, preferredMonth, preferredDay)) {
            return preferredDate;
        }

        if (isYearFirst) {
            return null;
        }

        const alternateMonth = dateInputOrder === 'day-first' ? first : second;
        const alternateDay = dateInputOrder === 'day-first' ? second : first;
        const alternateDate = otherOrderParser.parseDate(input, referenceDate, options);
        const alternateYear = numericDate[3].length <= 2 ? (alternateDate?.getFullYear() ?? year) : year;
        return matchesNumericDate(alternateDate, alternateYear, alternateMonth, alternateDay) ? alternateDate : null;
    }

    // Russian phrases and month names work regardless of the selected numeric-date order.
    return (
        preferredParser.parseDate(input, referenceDate, options) ??
        chrono.ru.parseDate(input, referenceDate, options) ??
        otherOrderParser.parseDate(input, referenceDate, options)
    );
}

function matchesNumericDate(parsed: Date | null, year: number, month: number, day: number): parsed is Date {
    if (parsed === null || parsed.getFullYear() !== year) {
        return false;
    }

    return parsed.getMonth() + 1 === month && parsed.getDate() === day;
}

/**
 * Like {@link parseTypedDateForDisplay} but also accounts for the 'Only future dates' setting.
 * @param fieldName
 * @param typedDate - what the user has entered, such as '2023-01-23' or 'tomorrow'
 * @returns the parsed date string. Includes "invalid" if {@code typedDate} was invalid.
 * @param forwardOnly
 */
export function parseTypedDateForDisplayUsingFutureDate(
    fieldName: 'start' | 'scheduled' | 'due' | 'done' | 'created' | 'cancelled',
    typedDate: string,
    forwardOnly: boolean,
    dateInputOrder: DateInputOrder = 'month-first',
    referenceDate: Date = new Date(),
): string {
    return resolveTypedTaskDate(fieldName, typedDate, forwardOnly, dateInputOrder, referenceDate).displayText;
}

/**
 * Read the entered value for a date field, and return the value to be saved in the edited task.
 * @param typedDate - what the user has entered, such as '2023-01-23' or 'tomorrow'
 * @param forwardDate
 */
export function parseTypedDateForSaving(
    typedDate: string,
    forwardDate: boolean,
    dateInputOrder: DateInputOrder = 'month-first',
    referenceDate: Date = new Date(),
): moment.Moment | null {
    return resolveTypedTaskDate('due', typedDate, forwardDate, dateInputOrder, referenceDate).date;
}

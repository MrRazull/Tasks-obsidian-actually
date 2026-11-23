import moment from 'moment';
import { resolveTypedTaskDate } from '../../src/DateTime/DateTools';

// begin-snippet: fix-window.moment-calls-in-tests
window.moment = moment;
// end-snippet

import {
    expectDateComparesAfter,
    expectDateComparesBefore,
    expectDateComparesEqual,
} from '../CustomMatchers/CustomMatchersForSorting';

// These are lower-level tests that the Task-based ones above, for ease of test coverage.
describe('compareBy', () => {
    it('compares correctly by date', () => {
        const earlierDate = '2022-01-01';
        const laterDate = '2022-02-01';
        const invalidDate = '2022-02-30';

        expectDateComparesBefore(earlierDate, laterDate);
        expectDateComparesEqual(earlierDate, earlierDate);
        expectDateComparesAfter(laterDate, earlierDate);

        expectDateComparesAfter(null, earlierDate); // no date sorts after valid dates
        expectDateComparesEqual(null, null);

        expectDateComparesBefore(invalidDate, null); // invalid dates sort before no date
        expectDateComparesEqual(invalidDate, invalidDate);
        expectDateComparesBefore(invalidDate, earlierDate); // invalid dates sort before valid ones
        expectDateComparesAfter(laterDate, invalidDate); // invalid dates sort before valid ones
    });
});

describe('resolveTypedTaskDate', () => {
    const referenceDate = new Date(2026, 10, 22, 12);

    it.each([
        ['month-first', '2027-04-11'],
        ['day-first', '2027-11-04'],
    ] as const)('uses the %s preference for ambiguous numeric input', (dateInputOrder, expectedDate) => {
        const result = resolveTypedTaskDate('due', '04/11/2027', true, dateInputOrder, referenceDate);

        expect(result.isValid).toBe(true);
        expect(result.displayText).toBe(expectedDate);
        expect(result.date?.format('YYYY-MM-DD')).toBe(expectedDate);
    });

    it.each([
        ['month-first', '2027-04-11'],
        ['day-first', '2027-11-04'],
    ] as const)('keeps Chrono year handling for a short year in %s order', (dateInputOrder, expectedDate) => {
        const result = resolveTypedTaskDate('due', '04/11/27', true, dateInputOrder, referenceDate);

        expect(result.displayText).toBe(expectedDate);
    });

    it('uses the unambiguous interpretation when it is the only possible one', () => {
        const result = resolveTypedTaskDate('due', '13/04/2027', false, 'month-first', referenceDate);

        expect(result.displayText).toBe('2027-04-13');
    });

    it.each(['month-first', 'day-first'] as const)(
        'supports Russian relative dates with %s input preference',
        (order) => {
            const tomorrow = resolveTypedTaskDate('scheduled', 'завтра', true, order, referenceDate);
            const threeDays = resolveTypedTaskDate('due', 'через 3 дня', true, order, referenceDate);

            expect(tomorrow.displayText).toBe('2026-11-23');
            expect(threeDays.displayText).toBe('2026-11-25');
        },
    );

    it('keeps ISO dates unchanged and rejects impossible numeric dates', () => {
        const iso = resolveTypedTaskDate('due', '2027-11-04', true, 'month-first', referenceDate);
        const impossible = resolveTypedTaskDate('due', '31/02/2027', true, 'day-first', referenceDate);

        expect(iso.displayText).toBe('2027-11-04');
        expect(impossible.isValid).toBe(false);
    });
});

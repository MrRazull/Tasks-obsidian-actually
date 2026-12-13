import { cleanup, fireEvent, render } from '@testing-library/svelte';
import moment from 'moment/moment';
import { i18n } from '../../src/i18n/i18n';
import DateEditorWrapper from './DateEditorWrapper.svelte';

import { getAndCheckRenderedElement } from './RenderingTestHelpers';

window.moment = moment;

function renderDateEditorWrapper(componentOptions: { forwardOnly: boolean }) {
    const { container } = render(DateEditorWrapper, componentOptions);

    expect(() => container).toBeTruthy();

    return container;
}

function testInputValue(container: HTMLElement, inputId: string, expectedText: string) {
    const input = getAndCheckRenderedElement<HTMLInputElement>(container, inputId);
    expect(input.value).toEqual(expectedText);
}

function testDatePickerValue(container: HTMLElement, expectedValue: string) {
    const datePicker = getAndCheckRenderedElement<HTMLInputElement>(container, 'date-editor-picker-due');
    expect(datePicker.value).toEqual(expectedValue);
}

function getDateQuickAction(container: HTMLElement, action: 'today' | 'tomorrow') {
    const button = container.querySelector<HTMLButtonElement>(
        '.tasks-modal-date-quick-action[data-date-quick-action="' + action + '"]',
    );
    expect(button).not.toBeNull();
    return button!;
}

async function testTypingInput(
    {
        userTyped,
        expectedLeftText,
        expectedRightText,
        expectedReturnedDate,
        expectedReturnedDateValidity = 'true',
    }: {
        userTyped: string;
        expectedLeftText: string;
        expectedRightText: string;
        expectedReturnedDate: string;
        expectedReturnedDateValidity?: 'true' | 'false';
    },
    { forwardOnly }: { forwardOnly: boolean } = { forwardOnly: true },
) {
    const container = renderDateEditorWrapper({ forwardOnly });

    const dueDateInput = getAndCheckRenderedElement<HTMLInputElement>(container, 'due');
    await fireEvent.input(dueDateInput, { target: { value: userTyped } });

    testInputValue(container, 'due', expectedLeftText);
    testInputValue(container, 'parsedDateFromDateEditor', expectedRightText);
    testInputValue(container, 'dueDateFromDateEditor', expectedReturnedDate);
    testInputValue(container, 'parsedDateValidFromDateEditor', expectedReturnedDateValidity);

    if (expectedReturnedDateValidity === 'true') {
        testDatePickerValue(container, expectedRightText);
    } else {
        const datePicker = container.ownerDocument.getElementById('date-editor-picker-due') as HTMLInputElement;
        expect(datePicker).toBeNull();
    }
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-04-20'));
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('date editor wrapper tests', () => {
    it('should initialise fields correctly', () => {
        const container = renderDateEditorWrapper({ forwardOnly: true });

        testInputValue(container, 'due', '');
        testInputValue(container, 'parsedDateFromDateEditor', '<i>no due date</i>');
        testInputValue(container, 'dueDateFromDateEditor', '');

        testDatePickerValue(container, '');

        const datePicker = getAndCheckRenderedElement<HTMLInputElement>(container, 'date-editor-picker-due');
        expect(datePicker.tabIndex).toBe(0);
        expect(datePicker.getAttribute('aria-label')).toBe(
            i18n.t('taskEditor.calendarFor', { field: i18n.t('taskFields.due') }),
        );
    });

    it('should replace an empty date field with typed date value', async () => {
        await testTypingInput({
            userTyped: '2024-10-01',
            expectedLeftText: '2024-10-01',
            expectedRightText: '2024-10-01',
            expectedReturnedDate: '2024-10-01',
        });
    });

    it('should replace an empty date field with typed abbreviation', async () => {
        await testTypingInput({
            userTyped: 'tm ',
            expectedLeftText: 'tomorrow',
            expectedRightText: '2024-04-21',
            expectedReturnedDate: 'tomorrow',
        });
    });

    it('should show an error message for invalid date', async () => {
        await testTypingInput({
            userTyped: 'blah',
            expectedLeftText: 'blah',
            expectedRightText: '<i>invalid due date</i>',
            expectedReturnedDate: 'blah',
            expectedReturnedDateValidity: 'false',
        });
    });

    it('should keep the quick actions available and repair an invalid date', async () => {
        const container = renderDateEditorWrapper({ forwardOnly: true });
        const dueDateInput = getAndCheckRenderedElement<HTMLInputElement>(container, 'due');

        await fireEvent.input(dueDateInput, { target: { value: 'not a date' } });
        testInputValue(container, 'due', 'not a date');
        testInputValue(container, 'parsedDateValidFromDateEditor', 'false');
        expect(container.ownerDocument.getElementById('date-editor-picker-due')).toBeNull();

        const today = getDateQuickAction(container, 'today');
        expect(today.getAttribute('aria-label')).toBe(
            i18n.t('taskEditor.todayFor', { field: i18n.t('taskFields.due') }),
        );
        await fireEvent.click(today);

        testInputValue(container, 'due', moment().format('YYYY-MM-DD'));
        testInputValue(container, 'parsedDateValidFromDateEditor', 'true');
        testDatePickerValue(container, moment().format('YYYY-MM-DD'));
    });

    it('should set the date to tomorrow using the local clock', async () => {
        const container = renderDateEditorWrapper({ forwardOnly: true });
        const tomorrow = getDateQuickAction(container, 'tomorrow');

        expect(tomorrow.getAttribute('aria-label')).toBe(
            i18n.t('taskEditor.tomorrowFor', { field: i18n.t('taskFields.due') }),
        );
        await fireEvent.click(tomorrow);

        testInputValue(container, 'due', moment().add(1, 'day').format('YYYY-MM-DD'));
        testDatePickerValue(container, moment().add(1, 'day').format('YYYY-MM-DD'));
    });

    it('should select a forward date', async () => {
        await testTypingInput(
            {
                userTyped: 'friday',
                expectedLeftText: 'friday',
                expectedRightText: '2024-04-26',
                expectedReturnedDate: 'friday',
            },
            { forwardOnly: true },
        );
    });

    it('should select a backward/earlier date', async () => {
        await testTypingInput(
            {
                userTyped: 'friday',
                expectedLeftText: 'friday',
                expectedRightText: '2024-04-19',
                expectedReturnedDate: 'friday',
            },
            { forwardOnly: false },
        );
    });

    it('should pick a date', async () => {
        const container = renderDateEditorWrapper({ forwardOnly: false });
        const datePicker = getAndCheckRenderedElement<HTMLInputElement>(container, 'date-editor-picker-due');

        await fireEvent.input(datePicker, { target: { value: '2024-11-03' } });

        expect(datePicker.value).toEqual('2024-11-03');

        testInputValue(container, 'due', '2024-11-03');
        testInputValue(container, 'parsedDateFromDateEditor', '2024-11-03');
        testInputValue(container, 'dueDateFromDateEditor', '2024-11-03');
        testInputValue(container, 'parsedDateValidFromDateEditor', 'true');
    });
});

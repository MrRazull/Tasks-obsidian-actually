import { render } from '@testing-library/svelte';
import moment from 'moment';
import { EditableTask } from '../../src/ui/EditableTask';
import { i18n } from '../../src/i18n/i18n';
import RecurrenceEditor from '../../src/ui/RecurrenceEditor.svelte';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

describe('RecurrenceEditor', () => {
    it('links the example and parsed rule to the input', () => {
        const task = new TaskBuilder().startDate('2026-12-01').build();
        const editableTask = EditableTask.fromTask(task, [task]);
        editableTask.recurrenceRule = 'every week when done';

        const { container } = render(RecurrenceEditor, { editableTask, isRecurrenceValid: true, accesskey: null });
        const input = container.querySelector<HTMLInputElement>('#recurrence');

        expect(input?.getAttribute('aria-describedby')).toBe('recurrence-help recurrence-preview');
        expect(input?.getAttribute('aria-invalid')).toBe('false');
        expect(container.querySelector('#recurrence-help')?.textContent).toBe(i18n.t('recurrenceEditor.example'));
        expect(container.querySelector('#recurrence-preview')?.textContent).toContain('every week when done');
    });

    it('shows a localized validation error beside the invalid rule', () => {
        const task = new TaskBuilder().startDate('2026-12-01').build();
        const editableTask = EditableTask.fromTask(task, [task]);
        editableTask.recurrenceRule = 'thisIsWrong';

        const { container } = render(RecurrenceEditor, { editableTask, isRecurrenceValid: true, accesskey: null });
        const input = container.querySelector<HTMLInputElement>('#recurrence');
        const preview = container.querySelector<HTMLElement>('#recurrence-preview');

        expect(input?.getAttribute('aria-invalid')).toBe('true');
        expect(preview?.textContent).toBe(i18n.t('recurrenceEditor.invalidRule'));
        expect(preview?.classList.contains('tasks-modal-recurrence-preview-error')).toBe(true);
    });
});

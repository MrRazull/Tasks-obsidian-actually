import moment from 'moment';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { TaskUpdateModal } from '../../src/TaskTools/TaskUpdateModal';
import { taskWithAppendedUpdate } from '../../src/TaskTools/TaskUpdate';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

afterEach(() => resetSettings());

describe('append task update', () => {
    it.each(['tasksPluginEmoji', 'dataview'] as const)(
        'appends text before serialized metadata and preserves the block anchor in %s format',
        (taskFormat) => {
            updateSettings({ taskFormat });
            const task = new TaskBuilder()
                .description('Review release notes #work')
                .dueDate('2026-12-05')
                .id('release-1')
                .blockLink(' ^release-anchor')
                .build();

            const updated = taskWithAppendedUpdate(task, 'Send the draft tomorrow');
            const line = updated.toFileLineString();
            const updateIndex = line.indexOf('Send the draft tomorrow');
            const dueIndex = line.indexOf(taskFormat === 'dataview' ? 'due::' : '📅');

            expect(updateIndex).toBeGreaterThan(0);
            expect(updateIndex).toBeLessThan(dueIndex);
            expect(line.endsWith('^release-anchor')).toBe(true);
            expect(line).toContain(taskFormat === 'dataview' ? 'id::' : '🆔');
        },
    );

    it('keeps an update on one Markdown line and rejects empty input', () => {
        const task = new TaskBuilder().description('Follow up').build();

        expect(taskWithAppendedUpdate(task, 'Check the response\nthen close the loop').description).toBe(
            'Follow up Check the response then close the loop',
        );
        expect(() => taskWithAppendedUpdate(task, '  \n  ')).toThrow('Enter an update');
    });

    it('labels the update field and makes preview the primary action', () => {
        const task = new TaskBuilder().description('Follow up').build();
        const modal = new TaskUpdateModal({ app: {} as any, task });
        modal.onOpen();

        const label = modal.contentEl.querySelector('label');
        expect(label?.classList.contains('tasks-quick-search-update-label')).toBe(true);
        expect(label?.querySelector('textarea')).not.toBeNull();
        expect(modal.contentEl.textContent).toContain('This will be added to the task line.');
        expect(modal.contentEl.querySelectorAll('button')).toHaveLength(2);
        expect(modal.contentEl.querySelector('.modal-button-container button.mod-cta')).not.toBeNull();
    });
});

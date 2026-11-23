import moment from 'moment';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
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
});

import moment from 'moment';
import { TaskLineChangesPreviewModal } from '../../src/TaskTools/TaskLineChangesPreviewModal';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

describe('task line changes preview modal', () => {
    it('shows every line when a task edit creates a recurrence replacement', () => {
        const task = new TaskBuilder().description('Complete recurring task').build();
        const modal = new TaskLineChangesPreviewModal({
            app: {} as any,
            changes: [
                {
                    task,
                    line: task.originalMarkdown,
                    followingLines: ['- [ ] Complete recurring task 🔁 every week'],
                },
            ],
        });

        modal.onOpen();

        expect(modal.contentEl.querySelector('.tasks-line-change-preview-after')?.textContent).toBe(
            `${task.originalMarkdown}\n- [ ] Complete recurring task 🔁 every week`,
        );
    });
});

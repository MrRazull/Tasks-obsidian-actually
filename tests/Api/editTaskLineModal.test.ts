import type { App } from 'obsidian';
import moment from 'moment';
import { Task } from '../../src/Task/Task';
import { editTaskLineModal } from '../../src/Api/editTaskLineModal';
import { taskFromLine } from '../../src/Commands/CreateOrEditTaskParser';
import { TaskModal } from '../__mocks__/TaskModal';
import type { TaskModalParams } from '../../src/Obsidian/TaskModal';
import { resetSettings, updateSettings } from '../../src/Config/Settings';

const app = {} as App;
const noOpOnSaveSettings = async () => {};

const createNewTask = (line = ''): Task => {
    return taskFromLine({ line, path: '' });
};

vi.mock('../../src/Obsidian/TaskModal', () => {
    return {
        TaskModal: vi.fn(function ({ app, task, onSubmit, onCancel, allTasks, allowDependencyEdits }: TaskModalParams) {
            return new TaskModal({ app, task, onSubmit, onCancel, allTasks, allowDependencyEdits });
        }),
    };
});

describe('APIv1 - editTaskLineModal', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('TaskModal.open() should be called', () => {
        const taskLine = '- [ ] ';
        editTaskLineModal(app, taskLine, [], noOpOnSaveSettings);

        expect(TaskModal.instance.open).toHaveBeenCalled();
    });

    it('should return the edited Markdown', async () => {
        const taskLine = '- [ ] Updated Task';
        const taskLinePromise = editTaskLineModal(app, '- [ ] Task Name', [], noOpOnSaveSettings);

        TaskModal.instance.onSubmit([createNewTask(taskLine)]);

        const result = await taskLinePromise;
        expect(result).toEqual('- [ ] Updated Task');
    });

    it('should return empty string on cancel', async () => {
        const taskLine = '- [ ] ';
        const taskLinePromise = editTaskLineModal(app, taskLine, [], noOpOnSaveSettings);

        TaskModal.instance.cancel();

        const result = await taskLinePromise;
        expect(result).toEqual('');
    });

    it('should pass allTasks to TaskModal', () => {
        const taskLine = '- [ ] Task Name';
        const allTasks = [createNewTask('- [ ] Task 1')];

        editTaskLineModal(app, taskLine, allTasks, noOpOnSaveSettings);

        expect(TaskModal.instance.allTasks).toEqual(allTasks);
    });

    it('displays the file date without persisting an unchanged inferred schedule', async () => {
        const previous = window.moment;
        window.moment = moment;
        updateSettings({ useFilenameAsScheduledDate: true, filenameAsDateFolders: ['Daily'] });
        try {
            const line = '- [ ] Keep this';
            const context = { sourcePath: 'Daily/2026-12-12.md' };
            const promise = editTaskLineModal(app, line, [], noOpOnSaveSettings, context);
            const task = TaskModal.instance.task;
            expect(task.scheduledDateIsInferred).toBe(true);
            expect(task.scheduledDate?.format('YYYY-MM-DD')).toBe('2026-12-12');
            TaskModal.instance.onSubmit([task]);
            expect(await promise).toBe(line);
            const moved = editTaskLineModal(app, line, [], noOpOnSaveSettings, context);
            TaskModal.instance.onSubmit([new Task({ ...task, scheduledDate: moment('2026-12-14') })]);
            expect(await moved).toContain('2026-12-14');
        } finally {
            resetSettings();
            window.moment = previous;
        }
    });

    it('disables dependency edits for a task-line API edit', () => {
        editTaskLineModal(app, '- [ ] Task Name', [], noOpOnSaveSettings);

        expect(TaskModal.instance.allowDependencyEdits).toBe(false);
    });
});

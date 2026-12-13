import moment from 'moment';
import type { Task } from 'Task/Task';
import type { TaskLineChange } from '../../src/Obsidian/TaskLineChanges';
import { GlobalFilter } from '../../src/Config/GlobalFilter';
import { Status } from '../../src/Statuses/Status';
import { OnCompletion } from '../../src/Task/OnCompletion';
import { replaceTaskWithTasks } from '../../src/Obsidian/File';
import { EditableTask } from '../../src/ui/EditableTask';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

vi.mock('../../src/Obsidian/File', () => ({
    replaceTaskWithTasks: vi.fn(),
}));

window.moment = moment;

function testEditableTaskDescriptionAndGlobalFilterOnSave({
    globalFilter,
    taskDescription,
    expectedEditableTaskDescription,
}: {
    globalFilter: string;
    taskDescription: string;
    expectedEditableTaskDescription: string;
}) {
    GlobalFilter.getInstance().set(globalFilter);
    const taskWithoutGlobalFilter = new TaskBuilder().description(taskDescription).build();

    const editableTask = EditableTask.fromTask(taskWithoutGlobalFilter, [taskWithoutGlobalFilter]);

    expect(editableTask.description).toEqual(expectedEditableTaskDescription);
}

describe('EditableTask tests', () => {
    beforeEach(() => {
        GlobalFilter.getInstance().reset();
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2024-05-01'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('should create an editable task without dependencies', () => {
        const taskToEdit = TaskBuilder.createFullyPopulatedTask();

        const editableTask = EditableTask.fromTask(taskToEdit, [taskToEdit]);

        expect(editableTask).toMatchInlineSnapshot(`
            EditableTask {
              "addGlobalFilterOnSave": false,
              "allowDependencyEdits": true,
              "blockedBy": [],
              "blocking": [],
              "cancelledDate": "2023-07-06",
              "createdDate": "2023-07-01",
              "dateInputOrder": "month-first",
              "dateReference": 2024-05-01T00:00:00.000Z,
              "description": "Do exercises #todo #health",
              "doneDate": "2023-07-05",
              "dueDate": "2023-07-04",
              "forwardOnly": true,
              "onCompletion": "delete",
              "originalBlocking": [],
              "priority": "medium",
              "recurrenceRule": "every day when done",
              "scheduledDate": "2023-07-03",
              "startDate": "2023-07-02",
              "status": Status {
                "configuration": StatusConfiguration {
                  "availableAsCommand": true,
                  "name": "Todo",
                  "nextStatusSymbol": "x",
                  "symbol": " ",
                  "type": "TODO",
                },
              },
              "unindexedBlockedByIds": [
                "123456",
                "abc123",
              ],
            }
        `);
    });

    it('should create an editable task with dependencies', () => {
        const taskToEdit = TaskBuilder.createFullyPopulatedTask();
        const blockingTask = new TaskBuilder().description('I am blocking the task to edit').id('123456').build();
        const blockedTask = new TaskBuilder()
            .description('I am blocked by the task to edit')
            .dependsOn(['abcdef'])
            .build();
        const allTasks = [taskToEdit, blockingTask, blockedTask];

        const editableTask = EditableTask.fromTask(taskToEdit, allTasks);

        expect(editableTask.blocking).toEqual([blockedTask]);
        expect(editableTask.blockedBy).toEqual([blockingTask]);
    });

    it('copies the full draft as Markdown without writing linked notes', () => {
        const taskToEdit = new TaskBuilder().description('Original').id('task-id').build();
        const withId = new TaskBuilder().description('Has an ID').id('external-id').build();
        const withoutId = new TaskBuilder().description('Needs an ID').build();
        const blocked = new TaskBuilder().description('Will be blocked').build();
        const removed = new TaskBuilder().description('Was blocked').dependsOn(['task-id']).build();
        const allTasks = [taskToEdit, withId, withoutId, blocked, removed];
        const editableTask = EditableTask.fromTask(taskToEdit, allTasks);
        editableTask.description = 'My draft';
        editableTask.dueDate = '2024-06-05';
        editableTask.priority = 'high';
        editableTask.recurrenceRule = 'every week';
        editableTask.blockedBy = [withId, withoutId];
        editableTask.blocking = [blocked];

        const draft = editableTask.toDraftMarkdown(taskToEdit);
        const [taskLine, details] = draft.split(/\n(.*)/s);
        expect(taskLine).toContain('- [ ] My draft');
        expect(taskLine).toContain('2024-06-05');
        expect(taskLine).toContain('\u23eb');
        expect(taskLine).toContain('every week');
        expect(taskLine).toContain('external-id');
        expect(details).toContain('Needs an ID');
        expect(details).toContain('Will be blocked');
        expect(details).toContain('Was blocked');
        expect(replaceTaskWithTasks).not.toHaveBeenCalled();
    });

    it('keeps unindexed dependency IDs in the draft and removes explicitly unlinked tasks', () => {
        const removed = new TaskBuilder().description('Removed dependency').id('remove-this').build();
        const task = new TaskBuilder().description('Original').dependsOn(['remove-this', 'keep-this']).build();
        const editableTask = EditableTask.fromTask(task, [task, removed]);
        editableTask.blockedBy = [];

        const markdown = editableTask.toDraftMarkdown(task);
        expect(markdown).toContain('keep-this');
        expect(markdown).not.toContain('remove-this');
        expect(replaceTaskWithTasks).not.toHaveBeenCalled();
    });

    it('does not change dependency IDs or write other tasks in a line-only form', async () => {
        const taskToEdit = new TaskBuilder().description('Task').dependsOn(['missing-id', 'existing-id']).build();
        const externalTask = new TaskBuilder().description('External task').id('existing-id').build();
        const allTasks = [taskToEdit, externalTask];
        const editableTask = EditableTask.fromTask(taskToEdit, allTasks, false);

        // Exercise the model guard even if a hidden control or caller mutates the fields.
        editableTask.blockedBy = [];
        editableTask.blocking = [externalTask];
        const updatedTasks = await editableTask.applyEdits(taskToEdit, allTasks);

        expect(updatedTasks[0].id).toBe('');
        expect(updatedTasks[0].dependsOn).toEqual(['missing-id', 'existing-id']);
        expect(replaceTaskWithTasks).not.toHaveBeenCalled();
    });

    it('keeps dependency editing enabled for the internal form by default', async () => {
        const taskToEdit = new TaskBuilder().description('Task').id('task-id').build();
        const externalTask = new TaskBuilder().description('External task').id('external-id').build();
        const allTasks = [taskToEdit, externalTask];
        const editableTask = EditableTask.fromTask(taskToEdit, allTasks);
        editableTask.blocking = [externalTask];

        const links: TaskLineChange[] = [];
        await editableTask.applyEdits(taskToEdit, allTasks, links);

        expect(replaceTaskWithTasks).not.toHaveBeenCalled();
        expect(links).toEqual([{ task: externalTask, line: expect.stringContaining('task-id') }]);
    });

    it('preserves unindexed link IDs in their original order when saving unrelated edits', async () => {
        const task = new TaskBuilder().description('Original').dependsOn(['missing', 'known', 'missing2']).build();
        const allTasks = [task, new TaskBuilder().description('Known').id('known').build()];
        const editor = EditableTask.fromTask(task, allTasks);
        editor.description = 'Updated';
        const [updated] = await editor.applyEdits(task, allTasks);
        expect(updated.dependsOn).toEqual(task.dependsOn);
    });

    it('should remember to add global filter when it is absent in task description', () => {
        testEditableTaskDescriptionAndGlobalFilterOnSave({
            globalFilter: '#todo',
            taskDescription: 'global filter is absent',
            expectedEditableTaskDescription: 'global filter is absent',
        });
    });

    it('should remember to add global filter when it is present in task description and remove it from the description', () => {
        testEditableTaskDescriptionAndGlobalFilterOnSave({
            globalFilter: '#important',
            taskDescription: '#important is the global filter',
            expectedEditableTaskDescription: 'is the global filter',
        });
    });

    it('should not add global filter by default (global filter was not set)', () => {
        testEditableTaskDescriptionAndGlobalFilterOnSave({
            globalFilter: GlobalFilter.empty,
            taskDescription: 'global filter has not been set',
            expectedEditableTaskDescription: 'global filter has not been set',
        });
    });

    it('should apply no edits to an empty task', async () => {
        const task = new TaskBuilder().build();
        const allTasks = [task];

        const editableTask = EditableTask.fromTask(task, allTasks);
        const appliedEdits = await editableTask.applyEdits(task, [task]);

        expect(appliedEdits).toEqual([task]);
    });

    it.fails('should apply no edits to a fully populated task', async () => {
        const task = TaskBuilder.createFullyPopulatedTask();
        const allTasks = [task];

        const editableTask = EditableTask.fromTask(task, allTasks);
        const appliedEdits = await editableTask.applyEdits(task, [task]);

        expect(appliedEdits).toEqual([task]);
    });

    it('should apply edit all fields in a fully populated task', async () => {
        const task = TaskBuilder.createFullyPopulatedTask();
        const allTasks = [task];

        const editableTask = EditableTask.fromTask(task, allTasks);

        editableTask.description = '';
        editableTask.status = Status.TODO;
        editableTask.priority = 'none';
        editableTask.onCompletion = OnCompletion.Ignore;
        editableTask.recurrenceRule = '';
        editableTask.createdDate = '';
        editableTask.startDate = '';
        editableTask.scheduledDate = '';
        editableTask.dueDate = '';
        editableTask.doneDate = '';
        editableTask.cancelledDate = '';
        editableTask.forwardOnly = true;
        editableTask.blockedBy = [];
        editableTask.blocking = [];

        const appliedEdits = await editableTask.applyEdits(task, allTasks);

        expect(appliedEdits.length).toEqual(1);
        expect(appliedEdits[0]).toMatchInlineSnapshot(`
            Task {
              "_cancelledDate": null,
              "_createdDate": null,
              "_doneDate": null,
              "_dueDate": null,
              "_scheduledDate": null,
              "_startDate": null,
              "_urgency": null,
              "blockLink": " ^dcf64c",
              "children": [],
              "dependsOn": [
                "123456",
                "abc123",
              ],
              "description": "",
              "id": "abcdef",
              "indentation": "  ",
              "listMarker": "-",
              "markdownHardBreak": "",
              "onCompletion": "",
              "originalMarkdown": "  - [ ] Do exercises #todo #health 🆔 abcdef ⛔ 123456,abc123 🔼 🔁 every day when done 🏁 delete ➕ 2023-07-01 🛫 2023-07-02 ⏳ 2023-07-03 📅 2023-07-04 ❌ 2023-07-06 ✅ 2023-07-05 ^dcf64c",
              "parent": null,
              "priority": "3",
              "recurrence": null,
              "scheduledDateIsInferred": false,
              "status": Status {
                "configuration": StatusConfiguration {
                  "availableAsCommand": true,
                  "name": "Todo",
                  "nextStatusSymbol": "x",
                  "symbol": " ",
                  "type": "TODO",
                },
              },
              "statusCharacter": " ",
              "tags": [
                "#todo",
                "#health",
              ],
              "taskLocation": TaskLocation {
                "_lineNumber": 17,
                "_precedingHeader": "My Header",
                "_sectionIndex": 3,
                "_sectionStart": 5,
                "_tasksFile": TasksFile {
                  "_cachedMetadata": {},
                  "_frontmatter": {
                    "tags": [],
                  },
                  "_outlinksInBody": [],
                  "_outlinksInProperties": [],
                  "_path": "some/folder/fileName.md",
                  "_tags": [],
                  "tFile": undefined,
                },
              },
            }
        `);
    });

    it('should set a date in YYYY-MM-DD format', async () => {
        const task = new TaskBuilder().build();
        const allTasks: Task[] = [];
        const editableTask = EditableTask.fromTask(task, allTasks);

        editableTask.dueDate = '2024-07-13';

        const editedTasks = await editableTask.applyEdits(task, allTasks);
        // TODO Why does this have the time 12:00?
        //      When I edit a task in the plugin, in the modal, and then group by the following, the time is midnight,
        //      so where is the time dropped in production code?
        //          group by function task.due.formatAsDateAndTime()
        //      Or have I misunderstood something?
        //      For now, I would just like assurance that this is the same behaviour as
        //      the code before this PR.... (I expect it is)
        expect(editedTasks[0].dueDate).toEqualMoment(moment('2024-07-13T12:00:00.000Z'));
    });

    it('should honour the forwardOnly value', async () => {
        vi.setSystemTime(new Date('2024-05-22')); // Wednesday 22nd May
        const task = new TaskBuilder().build();
        const allTasks: Task[] = [];
        const editableTask = EditableTask.fromTask(task, allTasks);

        editableTask.dueDate = 'tuesday';
        const tuesdayBefore = moment('2024-05-28T12:00:00.000Z');
        const tuesdayAfter = moment('2024-05-21T12:00:00.000Z');

        editableTask.forwardOnly = true;
        const tasksFutureDay = await editableTask.applyEdits(task, allTasks);
        expect(tasksFutureDay[0].dueDate).toEqualMoment(tuesdayBefore);

        editableTask.forwardOnly = false;
        const tasksClosestDay = await editableTask.applyEdits(task, allTasks);
        expect(tasksClosestDay[0].dueDate).toEqualMoment(tuesdayAfter);
    });
});

describe('parseAndValidateRecurrence() tests', () => {
    const emptyTask = new TaskBuilder().description('').build();

    const noRecurrenceRule = (editableTask: EditableTask) => {
        editableTask.recurrenceRule = '';
        return editableTask;
    };
    const invalidRecurrenceRule = (editableTask: EditableTask) => {
        editableTask.recurrenceRule = 'thisIsWrong';
        return editableTask;
    };
    const withRecurrenceRuleButNoHappensDate = (editableTask: EditableTask) => {
        editableTask.recurrenceRule = 'every day';
        return editableTask;
    };
    const withRecurrenceRuleAndHappensDate = (editableTask: EditableTask) => {
        editableTask.recurrenceRule = 'every 1 months when done'; // confirm that recurrence text is standardised
        editableTask.startDate = '2024-05-20';
        return editableTask;
    };

    it.each([
        // editable task, expected parsed recurrence, expected recurrence validity, expected status
        [noRecurrenceRule, '', true, 'notRecurring'],
        [invalidRecurrenceRule, '', false, 'invalidRule'],
        [withRecurrenceRuleButNoHappensDate, '', false, 'dateRequired'],
        [withRecurrenceRuleAndHappensDate, 'every month when done', true, 'valid'],
    ])(
        "editable task with '%s' fields should have '%s' parsed recurrence and its validity is %s",
        (
            taskEditor: (editableTask: EditableTask) => EditableTask,
            expectedParsedRecurrence: string,
            expectedRecurrenceValidity: boolean,
            expectedStatus: string,
        ) => {
            const editableTask = EditableTask.fromTask(emptyTask, [emptyTask]);
            const editedTask = taskEditor(editableTask);

            const { parsedRecurrence, isRecurrenceValid, status } = editedTask.parseAndValidateRecurrence();
            expect(parsedRecurrence).toEqual(expectedParsedRecurrence);
            expect(isRecurrenceValid).toEqual(expectedRecurrenceValidity);
            expect(status).toEqual(expectedStatus);
        },
    );
});

import { DateFallback } from '../DateTime/DateFallback';
import { i18n } from '../i18n/i18n';
import { GlobalFilter } from '../Config/GlobalFilter';
import { getSettings } from '../Config/Settings';
import { parseTypedDateForSaving } from '../DateTime/DateTools';
import type { DateInputOrder } from '../DateTime/DateInputOrder';
import { TaskRegularExpressions } from '../Task/TaskRegularExpressions';
import { PriorityTools } from '../lib/PriorityTools';
import type { TaskLineChange } from '../Obsidian/TaskLineChanges';
import type { Status } from '../Statuses/Status';
import type { OnCompletion } from '../Task/OnCompletion';
import { Occurrence } from '../Task/Occurrence';
import { Priority } from '../Task/Priority';
import { Recurrence } from '../Task/Recurrence';
import { Task } from '../Task/Task';
import { addDependencyToParent, ensureTaskHasId, generateUniqueId, removeDependency } from '../Task/TaskDependency';
import { StatusType } from '../Statuses/StatusConfiguration';

export type RecurrenceValidationStatus = 'notRecurring' | 'invalidRule' | 'dateRequired' | 'valid';

/**
 * {@link Task} objects are immutable. This class allows to create a mutable object from a {@link Task}, apply the edits,
 * and get the resulting task(s).
 *
 */
export class EditableTask {
    private readonly addGlobalFilterOnSave: boolean;
    private readonly allowDependencyEdits: boolean;
    private readonly originalBlocking: Task[];
    private readonly unindexedBlockedByIds: string[];
    public readonly dateReference: Date;
    public readonly dateInputOrder: DateInputOrder;

    // NEW_TASK_FIELD_EDIT_REQUIRED
    description: string;
    status: Status;
    priority: string;
    recurrenceRule: string;
    onCompletion: OnCompletion;
    createdDate: string;
    startDate: string;
    scheduledDate: string;
    dueDate: string;
    doneDate: string;
    cancelledDate: string;
    forwardOnly: boolean;
    blockedBy: Task[];
    blocking: Task[];

    private constructor(editableTask: {
        addGlobalFilterOnSave: boolean;
        allowDependencyEdits: boolean;
        originalBlocking: Task[];
        unindexedBlockedByIds: string[];
        dateReference: Date;
        dateInputOrder: DateInputOrder;

        // NEW_TASK_FIELD_EDIT_REQUIRED
        description: string;
        status: Status;
        priority: string;
        onCompletion: OnCompletion;
        recurrenceRule: string;
        createdDate: string;
        startDate: string;
        scheduledDate: string;
        dueDate: string;
        doneDate: string;
        cancelledDate: string;
        forwardOnly: boolean;
        blockedBy: Task[];
        blocking: Task[];
    }) {
        this.addGlobalFilterOnSave = editableTask.addGlobalFilterOnSave;
        this.allowDependencyEdits = editableTask.allowDependencyEdits;
        this.originalBlocking = editableTask.originalBlocking;
        this.unindexedBlockedByIds = editableTask.unindexedBlockedByIds;
        this.dateReference = editableTask.dateReference;
        this.dateInputOrder = editableTask.dateInputOrder;

        this.description = editableTask.description;
        this.status = editableTask.status;
        this.priority = editableTask.priority;
        this.onCompletion = editableTask.onCompletion;
        this.recurrenceRule = editableTask.recurrenceRule;
        this.createdDate = editableTask.createdDate;
        this.startDate = editableTask.startDate;
        this.scheduledDate = editableTask.scheduledDate;
        this.dueDate = editableTask.dueDate;
        this.doneDate = editableTask.doneDate;
        this.cancelledDate = editableTask.cancelledDate;
        this.forwardOnly = editableTask.forwardOnly;
        this.blockedBy = editableTask.blockedBy;
        this.blocking = editableTask.blocking;
    }

    /**
     * Use this factory to create an editable task from a {@link Task} object.
     *
     * @param task
     * @param allTasks
     */
    public static fromTask(task: Task, allTasks: Task[], allowDependencyEdits = true): EditableTask {
        const description = GlobalFilter.getInstance().removeAsWordFrom(task.description);
        // If we're displaying to the user the description without the global filter (i.e. it was removed in the method
        // above), or if the description did not include a global filter in the first place, we'll add the global filter
        // when saving the task.
        const addGlobalFilterOnSave =
            description != task.description || !GlobalFilter.getInstance().includedIn(task.description);

        let priority = 'none';
        if (task.priority === Priority.Lowest) {
            priority = 'lowest';
        } else if (task.priority === Priority.Low) {
            priority = 'low';
        } else if (task.priority === Priority.Medium) {
            priority = 'medium';
        } else if (task.priority === Priority.High) {
            priority = 'high';
        } else if (task.priority === Priority.Highest) {
            priority = 'highest';
        }

        const blockedBy: Task[] = [];
        const unindexedBlockedByIds: string[] = [];

        for (const taskId of task.dependsOn) {
            const depTask = allTasks.find((cacheTask) => cacheTask.id === taskId);
            if (depTask) {
                blockedBy.push(depTask);
            } else {
                unindexedBlockedByIds.push(taskId);
            }
        }

        const originalBlocking = allTasks.filter((cacheTask) => cacheTask.dependsOn.includes(task.id));
        const dateReference = new Date();
        const settings = getSettings();
        const { dateInputOrder } = settings;
        const autoCreatedDate =
            task.originalMarkdown.trim() === '' && settings.setCreatedDate
                ? window.moment().format(TaskRegularExpressions.dateFormat)
                : '';

        return new EditableTask({
            addGlobalFilterOnSave,
            allowDependencyEdits,
            originalBlocking,
            unindexedBlockedByIds,
            dateReference,
            dateInputOrder,

            // NEW_TASK_FIELD_EDIT_REQUIRED
            description,
            status: task.status,
            priority,
            recurrenceRule: task.recurrence ? task.recurrence.toText() : '',
            onCompletion: task.onCompletion,
            createdDate: task.created.formatAsDate() || autoCreatedDate,
            startDate: task.start.formatAsDate(),
            scheduledDate: task.scheduled.formatAsDate(),
            dueDate: task.due.formatAsDate(),
            doneDate: task.done.formatAsDate(),
            cancelledDate: task.cancelled.formatAsDate(),
            forwardOnly: true,
            blockedBy: blockedBy,
            blocking: originalBlocking,
        });
    }

    private buildDraft(task: Task): Task {
        // NEW_TASK_FIELD_EDIT_REQUIRED
        let description = this.description.trim();
        if (this.addGlobalFilterOnSave) {
            description = GlobalFilter.getInstance().prependTo(description);
        }

        const startDate = parseTypedDateForSaving(
            this.startDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );
        const scheduledDate = parseTypedDateForSaving(
            this.scheduledDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );
        const dueDate = parseTypedDateForSaving(
            this.dueDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );

        const cancelledDate = parseTypedDateForSaving(
            this.cancelledDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );
        const createdDate = parseTypedDateForSaving(
            this.createdDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );
        const doneDate = parseTypedDateForSaving(
            this.doneDate,
            this.forwardOnly,
            this.dateInputOrder,
            this.dateReference,
        );

        let recurrence: Recurrence | null = null;
        if (this.recurrenceRule) {
            recurrence = Recurrence.fromText({
                recurrenceRuleText: this.recurrenceRule,
                occurrence: new Occurrence({ startDate, scheduledDate, dueDate }),
            });
        }

        return new Task({
            ...task,
            description,
            status: this.status,
            priority: PriorityTools.priorityValue(this.priority),
            onCompletion: this.onCompletion,
            recurrence,
            startDate,
            scheduledDate,
            dueDate,
            doneDate,
            createdDate,
            cancelledDate,
        });
    }

    /** Serialize the form without changing this task or any linked task. */
    public toDraftMarkdown(task: Task): string {
        const draft = this.buildDraft(task);
        const dependsOn = this.allowDependencyEdits
            ? [...new Set([...this.blockedBy.map(({ id }) => id).filter(Boolean), ...this.unindexedBlockedByIds])]
            : task.dependsOn;
        const [serializable] = DateFallback.removeInferredStatusIfNeeded(task, [new Task({ ...draft, dependsOn })]);
        const details: string[] = [];
        const describeTask = (linked: Task) => `${linked.description} (${linked.path})`;
        const blockedByWithoutId = this.allowDependencyEdits ? this.blockedBy.filter(({ id }) => id === '') : [];
        if (blockedByWithoutId.length > 0) {
            details.push(`- ${i18n.t('taskEditor.draftBlockedBy')} ${blockedByWithoutId.map(describeTask).join('; ')}`);
        }
        if (this.allowDependencyEdits && this.blocking.length > 0) {
            details.push(`- ${i18n.t('taskEditor.draftBlocking')} ${this.blocking.map(describeTask).join('; ')}`);
        }
        if (this.allowDependencyEdits) {
            const removed = this.originalBlocking.filter((linked) => !this.blocking.includes(linked));
            if (removed.length > 0) {
                details.push(`- ${i18n.t('taskEditor.draftRemovedBlocking')} ${removed.map(describeTask).join('; ')}`);
            }
        }
        const unparsedFields = [
            [i18n.t('taskFields.start'), this.startDate, draft.startDate],
            [i18n.t('taskFields.scheduled'), this.scheduledDate, draft.scheduledDate],
            [i18n.t('taskFields.due'), this.dueDate, draft.dueDate],
            [i18n.t('taskEditor.draftFields.created'), this.createdDate, draft.createdDate],
            [i18n.t('taskEditor.draftFields.done'), this.doneDate, draft.doneDate],
            [i18n.t('taskEditor.draftFields.cancelled'), this.cancelledDate, draft.cancelledDate],
            [i18n.t('taskEditor.draftFields.recurrence'), this.recurrenceRule, draft.recurrence],
        ] as const;
        for (const [label, raw, parsed] of unparsedFields) {
            if (raw.trim() && !parsed) details.push(`- ${label}: ${raw}`);
        }
        return [serializable.toFileLineString(), ...details].join('\n');
    }

    /**
     * Generates a {@link Task} object from the current {@link EditableTask}. Use this to output the new tasks after the edits.
     *
     * There are cases where the output of the edits is more than one task, for example, completing a {@link Task} with {@link Recurrence}.
     *
     * @param task
     * @param allTasks
     */
    public async applyEdits(task: Task, allTasks: Task[], links: TaskLineChange[] = []): Promise<Task[]> {
        const draft = this.buildDraft(task);

        // Stage every linked edit before touching any note. The modal commits these
        // changes together, and retains a checked undo until the primary write succeeds.
        const blockedByWithIds: Task[] = [];
        const needsId =
            this.allowDependencyEdits &&
            (this.blockedBy.some((linked) => !linked.id) || (!task.id && this.blocking.length > 0));
        const ids = new Set(needsId ? allTasks.map((item) => item.id).filter(Boolean) : []);
        for (const id of task.dependsOn) ids.add(id);
        if (task.id) ids.add(task.id);
        const stage = (original: Task, updated: Task) => {
            const [serializable] = DateFallback.removeInferredStatusIfNeeded(original, [updated]);
            links.push({ task: original, line: serializable.toFileLineString() });
        };

        if (this.allowDependencyEdits) {
            for (const depTask of this.blockedBy) {
                const newDep = depTask.id ? depTask : ensureTaskHasId(depTask, [...ids]);
                if (!depTask.id) {
                    ids.add(newDep.id);
                    stage(depTask, newDep);
                }
                blockedByWithIds.push(newDep);
            }
        }

        let id = task.id;
        let removedBlocking: Task[] = [];
        let addedBlocking: Task[] = [];

        if (this.allowDependencyEdits) {
            if (!task.id && this.blocking.length > 0) {
                id = generateUniqueId([...ids]);
            }

            removedBlocking = this.originalBlocking.filter((task) => !this.blocking.includes(task));

            addedBlocking = this.blocking.filter((task) => !this.originalBlocking.includes(task));
        }

        const dependencies = new Set([...blockedByWithIds.map((linked) => linked.id), ...this.unindexedBlockedByIds]);
        // Keep both the order and IDs of prerequisites missing from the index.
        const retained = task.dependsOn.filter((id) => dependencies.has(id));
        const additions = Array.from(dependencies).filter((id) => !task.dependsOn.includes(id));
        // Keep the original status until the recurring task transition is applied.
        const updatedTask = new Task({
            ...draft,
            status: task.status,
            dependsOn: this.allowDependencyEdits ? [...retained, ...additions] : task.dependsOn,
            id,
        });

        if (this.allowDependencyEdits) {
            for (const blocking of removedBlocking) {
                const newParent = removeDependency(blocking, updatedTask);
                stage(blocking, newParent);
            }

            for (const blocking of addedBlocking) {
                const newParent = addDependencyToParent(blocking, updatedTask);
                stage(blocking, newParent);
            }
        }

        // Then apply the new status to the updated task, in case a new recurrence
        // needs to be created.
        const today = this.inferTodaysDate(this.status.type, draft.doneDate, draft.cancelledDate);
        return updatedTask.handleNewStatusWithRecurrenceInUsersOrder(this.status, today);
    }

    /**
     * If the user has manually edited the Done date or Cancelled date in the modal,
     * we need to tell Tasks to use a different `today` value in the status-editing code.
     * Here we calculate that inferred date.
     */
    private inferTodaysDate(
        newStatusType: StatusType,
        doneDate: moment.Moment | null,
        cancelledDate: moment.Moment | null,
    ) {
        if (newStatusType === StatusType.DONE && doneDate !== null) {
            // The status type of the edited task is DONE, so we need to preserve the
            // Done Date value in the modal as today's date,
            // for use in later code.
            // This is needed for scenarios including:
            //  - The task already had a done date before being edited
            //  - The user changed the status to Done, and then edited the machine-generted done date.
            return doneDate;
        }

        if (newStatusType === StatusType.CANCELLED && cancelledDate !== null) {
            // The status type of the edited task is CANCELLED, so we need to preserve the
            // Cancelled Date value in the modal as today's date.
            return cancelledDate;
        }

        // Otherwise, use the current date.
        return window.moment();
    }

    public parseAndValidateRecurrence(): {
        parsedRecurrence: string;
        isRecurrenceValid: boolean;
        status: RecurrenceValidationStatus;
    } {
        // NEW_TASK_FIELD_EDIT_REQUIRED
        if (!this.recurrenceRule) {
            return { parsedRecurrence: '', isRecurrenceValid: true, status: 'notRecurring' };
        }

        const recurrenceFromText = Recurrence.fromText({
            recurrenceRuleText: this.recurrenceRule,
            // Only for representation in the modal, no dates required.
            occurrence: new Occurrence({ startDate: null, scheduledDate: null, dueDate: null }),
        })?.toText();

        if (!recurrenceFromText) {
            return { parsedRecurrence: '', isRecurrenceValid: false, status: 'invalidRule' };
        }

        if (this.startDate || this.scheduledDate || this.dueDate) {
            return { parsedRecurrence: recurrenceFromText, isRecurrenceValid: true, status: 'valid' };
        }

        return { parsedRecurrence: '', isRecurrenceValid: false, status: 'dateRequired' };
    }
}

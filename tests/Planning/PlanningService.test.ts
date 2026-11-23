import moment from 'moment';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { Status } from '../../src/Statuses/Status';
import { Occurrence } from '../../src/Task/Occurrence';
import { Recurrence } from '../../src/Task/Recurrence';
import { Task } from '../../src/Task/Task';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import {
    buildReplanPreview,
    completeReview,
    createReview,
    getRecurrencePredictions,
    getReplanCandidates,
    getTodayOverview,
    getWaitingQueue,
    matchesReviewScope,
    parseTaskQueries,
    taskLineForRecurrenceOccurrence,
    taskLineWithScheduledDate,
} from '../../src/Planning/PlanningService';

window.moment = moment;

beforeEach(() => resetSettings());
afterEach(() => resetSettings());

describe('PlanningService', () => {
    it('groups overdue and scheduled tasks and returns tasks after their blockers are actually done', () => {
        const blocker = new TaskBuilder().id('blocker').status(Status.DONE).doneDate('2025-03-01').build();
        const due = new TaskBuilder().description('due').dueDate('2025-03-07').build();
        const scheduled = new TaskBuilder().description('scheduled').scheduledDate('2025-03-07').build();
        const followUp = new TaskBuilder().description('follow-up').dependsOn(['blocker']).build();

        const overview = getTodayOverview([blocker, due, scheduled, followUp], moment('2025-03-07'));

        expect(overview.due).toEqual([due]);
        expect(overview.scheduled).toEqual([scheduled]);
        expect(overview.dependencyFollowUp).toEqual([followUp]);
    });

    it('keeps blocked dependency chains and reports missing dependency IDs separately', () => {
        const rootBlocker = new TaskBuilder().description('root blocker').id('root').build();
        const middle = new TaskBuilder().description('middle').id('middle').dependsOn(['root']).build();
        const waiting = new TaskBuilder().description('waiting').id('waiting').dependsOn(['middle', 'missing']).build();

        const queue = getWaitingQueue([rootBlocker, middle, waiting]);
        const waitingItem = queue.find((item) => item.task === waiting)!;

        expect(waitingItem.chains).toEqual([[middle, rootBlocker]]);
        expect(waitingItem.missingDependencyIds).toEqual(['missing']);
    });

    it('terminates dependency cycles and keeps the cycle visible in the waiting chain', () => {
        const first = new TaskBuilder().description('first').id('first').dependsOn(['second']).build();
        const second = new TaskBuilder().description('second').id('second').dependsOn(['first']).build();

        const queue = getWaitingQueue([first, second]);

        expect(queue.find((item) => item.task === first)?.chains).toEqual([[second, first]]);
        expect(queue.find((item) => item.task === second)?.chains).toEqual([[first, second]]);
    });

    it('does not put missing-only dependencies into the ready-after-blockers section', () => {
        const missingOnly = new TaskBuilder().dependsOn(['no-such-task']).build();
        const overview = getTodayOverview([missingOnly], moment('2025-03-07'));
        expect(overview.dependencyFollowUp).toEqual([]);
        expect(getWaitingQueue([missingOnly])).toHaveLength(1);
    });

    it('only offers scheduled tasks for replanning and marks due-date conflicts in the preview', () => {
        const dueOnly = new TaskBuilder().description('due only').dueDate('2025-04-02').build();
        const conflict = new TaskBuilder()
            .description('conflict')
            .scheduledDate('2025-04-01')
            .dueDate('2025-04-02')
            .build();
        const okay = new TaskBuilder().description('okay').scheduledDate('2025-04-01').build();
        const done = new TaskBuilder().status(Status.DONE).scheduledDate('2025-04-01').build();

        expect(getReplanCandidates([dueOnly, conflict, okay, done])).toEqual([conflict, okay]);
        const preview = buildReplanPreview([conflict, okay], '2025-04-03');
        expect(preview.map((item) => item.dueConflict)).toEqual([true, false]);
    });

    it('builds a one-line scheduled date replacement without marking the task complete', () => {
        const task = new TaskBuilder().description('keep this task').scheduledDate('2025-04-01').build();
        const line = taskLineWithScheduledDate(task, '2025-04-03');

        expect(line).toContain('keep this task');
        expect(line).toContain('2025-04-03');
        expect(line).toMatch(/- \[ \]/);
        expect(task.isDone).toBe(false);
    });

    it.each(['tasksPluginEmoji', 'dataview'] as const)(
        'round-trips a replanned date through the %s task format',
        (taskFormat) => {
            updateSettings({ taskFormat });
            const original = new TaskBuilder()
                .description('format task')
                .scheduledDate('2025-04-01')
                .dueDate('2025-04-04')
                .build();
            const replacement = taskLineWithScheduledDate(original, '2025-04-03');
            const parsed = Task.parseTaskSignifiers(replacement!, original.taskLocation, null);

            expect(parsed?.scheduledDate?.format('YYYY-MM-DD')).toBe('2025-04-03');
            expect(parsed?.dueDate?.format('YYYY-MM-DD')).toBe('2025-04-04');
            expect(parsed?.isDone).toBe(false);
        },
    );

    it('creates periodic review checkpoints from the actual completion date', () => {
        const review = createReview({
            name: 'Weekly review',
            scope: { kind: 'folder', value: 'Projects' },
            interval: 'every week',
            firstDate: '2025-03-01',
            id: 'weekly-review',
        });

        expect(review).not.toBeNull();
        const completed = completeReview(review!, moment('2025-03-10'));
        expect(completed.lastCompletedDate).toBe('2025-03-10');
        expect(completed.nextDate).toBe('2025-03-17');
        expect(review!.nextDate).toBe('2025-03-01');
    });

    it('rejects an invalid review recurrence rule', () => {
        expect(
            createReview({
                name: 'Bad review',
                scope: { kind: 'tag', value: 'work' },
                interval: 'not a recurrence',
                firstDate: '2025-03-01',
            }),
        ).toBeNull();
    });

    it('matches folder and tag review scopes against tasks', () => {
        const projectTask = new TaskBuilder().path('Projects/One.md').tags(['#work']).build();
        const otherTask = new TaskBuilder().path('Archive/Old.md').tags(['#home']).build();
        const folderReview = createReview({
            name: 'Projects',
            scope: { kind: 'folder', value: 'Projects' },
            interval: 'every month',
            firstDate: '2025-03-01',
        })!;
        const tagReview = createReview({
            name: 'Work',
            scope: { kind: 'tag', value: 'work' },
            interval: 'every month',
            firstDate: '2025-03-01',
        })!;

        expect(matchesReviewScope(folderReview, [projectTask, otherTask]).tasks).toEqual([projectTask]);
        expect(matchesReviewScope(tagReview, [projectTask, otherTask]).tasks).toEqual([projectTask]);
    });

    it('applies an existing Tasks query as a periodic review scope', () => {
        const projectTask = new TaskBuilder().description('project task').path('Projects/One.md').build();
        const otherTask = new TaskBuilder().description('archive task').path('Archive/Old.md').build();
        const review = createReview({
            name: 'Project query',
            scope: {
                kind: 'query',
                value: 'path includes Projects',
                path: 'Reviews.md',
                label: 'Reviews.md · Tasks query 1',
            },
            interval: 'every month',
            firstDate: '2025-03-01',
        })!;

        expect(matchesReviewScope(review, [projectTask, otherTask]).tasks).toEqual([projectTask]);
    });

    it('extracts only existing Tasks query blocks for reusable review scopes', () => {
        const source = [
            '```tasks',
            'not done',
            'path includes Projects',
            '```',
            '',
            '```dataview',
            'TABLE file.name',
            '```',
        ].join('\n');
        const queries = parseTaskQueries(source, 'Reviews.md');

        expect(queries).toEqual([
            {
                id: 'Reviews.md#1',
                label: 'Reviews.md · Tasks query 1',
                path: 'Reviews.md',
                source: 'not done\npath includes Projects',
            },
        ]);
    });

    it('distinguishes stored recurring tasks from read-only recurrence predictions', () => {
        const recurrence = Recurrence.fromText({
            recurrenceRuleText: 'every week when done',
            occurrence: new Occurrence({ dueDate: moment('2025-03-01') }),
        });
        const recurring = new TaskBuilder()
            .description('recurring')
            .dueDate('2025-03-01')
            .recurrence(recurrence)
            .build();
        const prediction = getRecurrencePredictions([recurring], moment('2025-03-10'))[0];

        expect(prediction.task).toBe(recurring);
        expect(prediction.nextOccurrence).toBeNull();
        expect(prediction.afterCompletion?.dueDate?.format('YYYY-MM-DD')).toBe('2025-03-17');
        expect(taskLineForRecurrenceOccurrence(recurring, prediction.afterCompletion)).toContain('2025-03-17');
        expect(recurring.originalMarkdown).not.toContain('2025-03-17');
    });

    it('keeps ordinary calendar predictions separate from the after-completion branch', () => {
        const recurrence = Recurrence.fromText({
            recurrenceRuleText: 'every week',
            occurrence: new Occurrence({ dueDate: moment('2025-03-01') }),
        });
        const recurring = new TaskBuilder().dueDate('2025-03-01').recurrence(recurrence).build();

        const prediction = getRecurrencePredictions([recurring], moment('2025-03-10'))[0];

        expect(prediction.nextOccurrence?.dueDate?.format('YYYY-MM-DD')).toBe('2025-03-08');
        expect(prediction.afterCompletion).toBeNull();
    });
});

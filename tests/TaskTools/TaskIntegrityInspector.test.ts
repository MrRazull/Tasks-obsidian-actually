import moment from 'moment';
import { inspectTaskIntegrity, taskWithSuggestedFix } from '../../src/TaskTools/TaskIntegrityInspector';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

describe('task integrity inspector', () => {
    it('detects duplicate IDs, missing dependency IDs, date/status conflicts, and dependency cycles', () => {
        const duplicateOne = new TaskBuilder().description('First ID').id('duplicate').build();
        const duplicateTwo = new TaskBuilder().description('Second ID').id('duplicate').build();
        const missingDependency = new TaskBuilder()
            .description('Missing dependency')
            .id('has-missing-dependency')
            .dependsOn(['absent'])
            .build();
        const dateConflict = new TaskBuilder()
            .description('Date conflict')
            .id('date-conflict')
            .startDate('2026-08-05')
            .scheduledDate('2026-08-04')
            .dueDate('2026-08-03')
            .doneDate('2026-08-02')
            .build();
        const cycleA = new TaskBuilder().description('Cycle A').id('cycle-a').dependsOn(['cycle-b']).build();
        const cycleB = new TaskBuilder().description('Cycle B').id('cycle-b').dependsOn(['cycle-a']).build();

        const issues = inspectTaskIntegrity([
            duplicateOne,
            duplicateTwo,
            missingDependency,
            dateConflict,
            cycleA,
            cycleB,
        ]);

        expect(issues.map((issue) => issue.type)).toEqual(
            expect.arrayContaining([
                'duplicate-id',
                'missing-dependency',
                'date-order',
                'status-date',
                'dependency-cycle',
            ]),
        );
        expect(issues.filter((issue) => issue.type === 'dependency-cycle')).toHaveLength(1);
        expect(issues.find((issue) => issue.type === 'missing-dependency')?.missingIds).toEqual(['absent']);
    });

    it('provides previewable fixes for duplicate IDs and missing references', () => {
        const duplicateOne = new TaskBuilder().description('First ID').id('duplicate').build();
        const duplicateTwo = new TaskBuilder().description('Second ID').id('duplicate').build();
        const dependent = new TaskBuilder()
            .description('Dependent')
            .id('dependent')
            .dependsOn(['duplicate', 'absent'])
            .build();
        const tasks = [duplicateOne, duplicateTwo, dependent];
        const issues = inspectTaskIntegrity(tasks);
        const reservedIds: string[] = [];

        const duplicateFix = taskWithSuggestedFix(
            duplicateTwo,
            issues.find((issue) => issue.type === 'duplicate-id')!,
            tasks,
            reservedIds,
        );
        const missingFix = taskWithSuggestedFix(
            dependent,
            issues.find((issue) => issue.type === 'missing-dependency')!,
            tasks,
            reservedIds,
        );

        expect(duplicateFix?.id).not.toBe('duplicate');
        expect(dependent.dependsOn).toEqual(['duplicate', 'absent']);
        expect(missingFix?.dependsOn).toEqual(['duplicate']);
    });

    it('keeps one stable ID owner and composes two fixes for the same source task', () => {
        const canonical = new TaskBuilder()
            .description('Canonical ID owner')
            .path('A.md')
            .lineNumber(2)
            .id('shared-id')
            .build();
        const duplicateWithMissingDependency = new TaskBuilder()
            .description('Duplicate and missing dependency')
            .path('B.md')
            .lineNumber(8)
            .id('shared-id')
            .dependsOn(['absent'])
            .build();
        const pointsAtCanonical = new TaskBuilder()
            .description('Points to canonical')
            .path('C.md')
            .id('dependent')
            .dependsOn(['shared-id'])
            .build();
        const tasks = [duplicateWithMissingDependency, canonical, pointsAtCanonical];
        const issues = inspectTaskIntegrity(tasks);
        const duplicateIssue = issues.find((issue) => issue.type === 'duplicate-id')!;
        const missingIssue = issues.find((issue) => issue.type === 'missing-dependency')!;
        const reservedIds: string[] = [];

        expect(duplicateIssue.task).toBe(duplicateWithMissingDependency);
        expect(duplicateIssue.relatedTasks).toEqual([canonical]);
        const afterIdFix = taskWithSuggestedFix(duplicateWithMissingDependency, duplicateIssue, tasks, reservedIds)!;
        const afterBothFixes = taskWithSuggestedFix(afterIdFix, missingIssue, tasks, reservedIds)!;

        expect(canonical.id).toBe('shared-id');
        expect(pointsAtCanonical.dependsOn).toEqual(['shared-id']);
        expect(afterBothFixes.id).not.toBe('shared-id');
        expect(afterBothFixes.dependsOn).toEqual([]);
    });
});

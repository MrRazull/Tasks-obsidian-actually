import moment from 'moment';
import { GlobalQuery } from '../../src/Config/GlobalQuery';
import { resetSettings } from '../../src/Config/Settings';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { previewTaskMembership, previewTaskQueryChanges } from '../../src/TaskTools/TaskQueryPreview';

window.moment = moment;

afterEach(() => {
    GlobalQuery.getInstance().reset();
    resetSettings();
});

describe('task query preview', () => {
    const release = new TaskBuilder().description('Release notes').path('Release.md').build();
    const report = new TaskBuilder().description('Monthly report').path('Report.md').build();
    const both = new TaskBuilder().description('Release report').path('Both.md').build();

    it('compares added and excluded tasks and explains the filter that excluded each one', () => {
        const preview = previewTaskQueryChanges(
            [release, report, both],
            'description includes release',
            'description includes report',
        );

        expect(preview.added.map((entry) => entry.task)).toEqual([report]);
        expect(preview.added[0].reason).toEqual({
            type: 'filter',
            instruction: 'description includes release',
        });
        expect(preview.excluded.map((entry) => entry.task)).toEqual([release]);
        expect(preview.excluded[0].reason).toEqual({
            type: 'filter',
            instruction: 'description includes report',
        });
    });

    it('explains when a matching task is outside the result limit', () => {
        const second = new TaskBuilder().description('Task second').path('B.md').build();
        const first = new TaskBuilder().description('Task first').path('A.md').build();
        const preview = previewTaskQueryChanges(
            [first, second],
            'description includes Task\nsort by description\nlimit to 1',
            'description includes Task',
        );

        expect(preview.added.map((entry) => entry.task)).toEqual([second]);
        expect(preview.added[0].reason).toEqual({ type: 'limit' });
    });

    it('reports query errors without inventing membership changes', () => {
        const preview = previewTaskQueryChanges([release], 'NOT A QUERY INSTRUCTION', '');

        expect(preview.error).toContain('Problem');
        expect(preview.added).toEqual([]);
        expect(preview.excluded).toEqual([]);
    });

    it('compares the effective query with Global Query unless the proposed query ignores it', () => {
        GlobalQuery.getInstance().set('path includes Projects');
        const inProject = new TaskBuilder().description('Release project').path('Projects/Release.md').build();
        const inArchive = new TaskBuilder().description('Release archive').path('Archive/Release.md').build();

        const preview = previewTaskQueryChanges([inProject, inArchive], '', 'ignore global query');

        expect(preview.currentTasks).toEqual([inProject]);
        expect(new Set(preview.proposedTasks)).toEqual(new Set([inProject, inArchive]));
        expect(preview.added).toMatchObject([
            { task: inArchive, reason: { type: 'filter', instruction: 'path includes Projects' } },
        ]);
    });

    it('explains pinned control task membership in both queries', () => {
        const preview = previewTaskQueryChanges(
            [release, report],
            'description includes release',
            'description includes report',
        );

        expect(previewTaskMembership(preview, release, [release, report])).toMatchObject({
            inCurrent: true,
            inProposed: false,
            proposedReason: { type: 'filter', instruction: 'description includes report' },
        });
    });
});

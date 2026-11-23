import moment from 'moment';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { applyTaskDateRulesToLine, inferDiaryDate } from '../../src/Capture/TaskDateRules';
import type { TaskDateRule } from '../../src/Config/TaskDateRule';
import { Task } from '../../src/Task/Task';
import { TaskLocation } from '../../src/Task/TaskLocation';
import { TasksFile } from '../../src/Scripting/TasksFile';

window.moment = moment;

const referenceDate = new Date(2026, 10, 22, 12);

function rule(overrides: Partial<TaskDateRule>): TaskDateRule {
    return {
        folder: 'Projects',
        tag: '#work',
        created: '',
        start: '',
        scheduled: '',
        due: '',
        ...overrides,
    };
}

function apply(
    line: string,
    rules: TaskDateRule[],
    options: Partial<Parameters<typeof applyTaskDateRulesToLine>[0]> = {},
) {
    return applyTaskDateRulesToLine({
        line,
        filePath: 'Projects/Release.md',
        rules,
        dateInputOrder: 'month-first',
        diaryDateMode: 'infer',
        diaryDate: null,
        referenceDate,
        ...options,
    });
}

describe('task date rules', () => {
    beforeEach(() => resetSettings());
    afterEach(() => resetSettings());

    it('uses the first matching folder and inline-tag rule for each field', () => {
        const result = apply('- [ ] Ship the release #work', [
            rule({ folder: 'Archive', due: 'tomorrow' }),
            rule({ scheduled: 'none', due: '+3d' }),
            rule({ due: '+5d' }),
        ]);

        expect(result.line).toBe('- [ ] Ship the release #work 📅 2026-11-25');
        expect(result.applied.scheduled?.ruleIndex).toBe(1);
        expect(result.applied.due?.ruleIndex).toBe(1);
    });

    it('requires a task inline tag and does not infer a match from note metadata', () => {
        const result = apply('- [ ] Ship the release', [rule({ due: 'tomorrow' })]);

        expect(result.line).toBe('- [ ] Ship the release');
        expect(result.applied.due).toBeUndefined();
    });

    it('preserves manual dates and explicit no-date actions', () => {
        const line = '- [ ] Ship the release #work 📅 2026-12-01 ^release-id';
        const result = apply(line, [rule({ created: 'none', due: '2026-12-03' })]);

        expect(result.line).toBe(line);
        expect(result.autoFields.created?.value).toBe(null);
        expect(result.applied.created?.value).toBe(null);
    });

    it('places generated dates before a task anchor', () => {
        const result = apply('- [ ] Ship the release #work ^release-id', [rule({ created: 'today', due: '+3d' })]);

        expect(result.line).toBe('- [ ] Ship the release #work ➕ 2026-11-22 📅 2026-11-25 ^release-id');
    });

    it('uses the diary date as a reference or writes it when requested', () => {
        const inferred = apply('- [ ] Review the journal #work', [rule({ due: 'today' })], {
            diaryDate: '2026-12-05',
            diaryDateMode: 'infer',
        });
        const written = apply('- [ ] Review the journal #work', [rule({ due: 'diary' })], {
            diaryDate: '2026-12-05',
            diaryDateMode: 'write',
        });

        expect(inferred.line).toContain('📅 2026-12-05');
        expect(written.line).toContain('📅 2026-12-05');
    });

    it('infers a diary date from frontmatter or an ISO note name', () => {
        expect(inferDiaryDate('Journal/No date.md', { date: new Date('2026-12-05T00:00:00.000Z') })).toBe('2026-12-05');
        expect(inferDiaryDate('Journal/2026-12-06.md')).toBe('2026-12-06');
    });

    it('re-evaluates a generated date when a tracked task tag changes', () => {
        const initial = apply('- [ ] Ship the release #work', [rule({ due: '+3d' })]);
        const changedLine = initial.line.replace('#work', '#personal');
        const updated = apply(changedLine, [rule({ tag: '#personal', due: '+7d' })], {
            autoFields: initial.autoFields,
        });

        expect(updated.line).toBe('- [ ] Ship the release #personal 📅 2026-11-29');
    });

    it('removes a generated date when its tag rule no longer matches', () => {
        const initial = apply('- [ ] Ship the release #work', [rule({ due: '+3d' })]);
        const changedLine = initial.line.replace(' #work', '');
        const updated = apply(changedLine, [rule({ due: '+3d' })], { autoFields: initial.autoFields });

        expect(updated.line).toBe('- [ ] Ship the release');
        expect(updated.autoFields.due).toBeUndefined();
    });

    it('treats a changed generated marker as a manual date', () => {
        const initial = apply('- [ ] Ship the release #work', [rule({ due: '+3d' })]);
        const manualLine = initial.line.replace('2026-11-25', '2026-12-10');
        const updated = apply(manualLine.replace('#work', '#personal'), [rule({ tag: '#personal', due: '+7d' })], {
            autoFields: initial.autoFields,
        });

        expect(updated.line).toBe('- [ ] Ship the release #personal 📅 2026-12-10');
        expect(updated.autoFields.due?.source).toBe('manual');
    });

    it('writes and reads dates in the selected Dataview inline-field format', () => {
        updateSettings({ taskFormat: 'dataview' });
        const result = apply('- [ ] Ship the release #work', [rule({ due: '+3d' })]);
        const parsed = Task.parseTaskSignifiers(
            result.line,
            TaskLocation.fromUnknownPosition(new TasksFile('Projects/Release.md')),
            null,
        );

        expect(result.line).toBe('- [ ] Ship the release #work  [due:: 2026-11-25]');
        expect(parsed?.dueDate?.format('YYYY-MM-DD')).toBe('2026-11-25');
    });
});

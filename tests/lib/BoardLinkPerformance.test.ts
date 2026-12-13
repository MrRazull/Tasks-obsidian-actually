import moment from 'moment';
import type { App } from 'obsidian';
import { updateSettings } from '../../src/Config/Settings';
import { QuickSearchTaskSearch } from '../../src/lib/QuickSearchTasks';
import { QuickSearchTasksModal } from '../../src/ui/QuickSearchTasksModal';
import { boardActionFor } from '../../src/ui/BoardNavigation';
import { TaskRegularExpressions } from '../../src/Task/TaskRegularExpressions';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

window.moment = moment;

const median = (values: number[]) =>
    Number([...values].sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(3));
const kib = (bytes: number) => Number((bytes / 1024).toFixed(1));

function measure(run: () => number, loops = 1) {
    for (let i = 0; i < 4; i++) run();
    const cpuMs: number[] = [],
        elapsedMs: number[] = [];
    let checksum = 0;
    global.gc?.();
    const beforeOp = process.memoryUsage().heapUsed;
    run();
    const singleHeapDeltaKiB = kib(process.memoryUsage().heapUsed - beforeOp);
    global.gc?.();
    const baseline = process.memoryUsage().heapUsed;
    for (let sample = 0; sample < 13; sample++) {
        const cpu = process.cpuUsage();
        const start = performance.now();
        for (let i = 0; i < loops; i++) checksum += run();
        elapsedMs.push((performance.now() - start) / loops);
        const used = process.cpuUsage(cpu);
        cpuMs.push((used.user + used.system) / 1000 / loops);
    }
    global.gc?.();
    return {
        medianMs: median(elapsedMs),
        medianCpuMs: median(cpuMs),
        singleHeapDeltaKiB,
        retainedKiB: kib(process.memoryUsage().heapUsed - baseline),
        checksum,
    };
}

function compareTagStrategies(texts: string[]) {
    const baseline = (s: string) => s.replace(TaskRegularExpressions.hashTags, '').trim();
    const candidate = (s: string) => (s.includes('#') ? baseline(s) : s.trim());
    const run = (fn: (s: string) => string) => {
        let checksum = 0;
        const cpu = process.cpuUsage();
        const start = performance.now();
        for (let i = 0; i < 8; i++) for (const text of texts) checksum += fn(text).length;
        const elapsed = (performance.now() - start) / 8;
        const used = process.cpuUsage(cpu);
        return { elapsed, cpuMs: (used.user + used.system) / 8000, checksum };
    };
    const before: ReturnType<typeof run>[] = [],
        after: ReturnType<typeof run>[] = [];
    for (let i = 0; i < 16; i++) {
        const first = run(i % 2 === 0 ? baseline : candidate);
        const second = run(i % 2 === 0 ? candidate : baseline);
        expect(first.checksum).toEqual(second.checksum);
        if (i >= 3) {
            before.push(i % 2 === 0 ? first : second);
            after.push(i % 2 === 0 ? second : first);
        }
    }
    const summary = (rows: typeof before) => ({
        ms: median(rows.map((r) => r.elapsed)),
        cpuMs: median(rows.map((r) => r.cpuMs)),
    });
    return { before: summary(before), after: summary(after) };
}

// Opt in with ../bench-tasks.cjs. No files are read from an Obsidian vault.
describe.skipIf(process.env.TASKS_BOARD_BENCHMARK !== '1')('Task search and board command performance', () => {
    it('measures fixed synthetic snapshots without rendering the DOM', () => {
        expect(typeof global.gc).toBe('function');
        updateSettings({ quickSearch: { fuzzyMatching: false, includeCompleted: true, wholeIndex: true } });
        global.gc?.();
        const baseline = process.memoryUsage().heapUsed;
        const tasks = Array.from({ length: 10000 }, (_, i) =>
            new TaskBuilder()
                .path('Folder-' + Math.floor(i / 5000) + '/Note-' + Math.floor((i % 5000) / 10) + '.md')
                .lineNumber(i % 10)
                .description(
                    (i % 100 === 0 ? 'Release' : 'Prepare') +
                        ' work item ' +
                        i +
                        ' for the next milestone' +
                        (i % 5 === 0 ? ' #команда' : ''),
                )
                .build(),
        );
        global.gc?.();
        const fixtureKiB = kib(process.memoryUsage().heapUsed - baseline);
        const updated = tasks.slice();
        updated[9981] = new TaskBuilder().path(tasks[9981].path).lineNumber(1).description('Updated item').build();
        let data = tasks;
        const search = new QuickSearchTaskSearch();
        const modal = new QuickSearchTasksModal(
            {} as App,
            () => data,
            async () => {},
        );
        const query = 'release';
        const app = {
            plugins: {
                plugins: {
                    'obsidian-kanban': {
                        cardNavigation: { canOpen: () => false, canLink: () => true, link: async () => false },
                    },
                },
            },
        } as unknown as App;
        expect(modal.getSuggestions(query)).toHaveLength(100);
        const results = {
            taskCount: tasks.length,
            noteCount: 1000,
            fixtureKiB,
            matchText: measure(() => {
                let len = 0;
                for (const task of tasks) len += task.descriptionWithoutTags.length;
                return len;
            }, 5),
            freshSearch: measure(() => {
                data = data === tasks ? updated : tasks;
                return search.search(data, query).results.length;
            }, 3),
            labelsAfterChange: measure(() => {
                data = data === tasks ? updated : tasks;
                modal['updateTaskSourceLabels'](data);
                return modal['taskSourceLabels'].size;
            }, 3),
            refreshAfterChange: measure(() => {
                data = data === tasks ? updated : tasks;
                return modal.getSuggestions(query).length;
            }, 3),
            visibility10k: measure(() => {
                let count = 0;
                for (const task of tasks) if (boardActionFor(app, task) === 'link') count++;
                return count;
            }, 10),
        };
        expect(results.refreshAfterChange.checksum).toBe(3900);
        expect(results.labelsAfterChange.checksum).toBe(39000);
        expect(results.visibility10k.checksum).toBe(1300000);
        const sample = tasks.map((task) => task.description);
        console.log(
            'TAGS_PAIRED ' +
                JSON.stringify({
                    mixed: compareTagStrategies(sample),
                    noTags: compareTagStrategies(sample.map((text) => text.split(' #')[0])),
                    allTagged: compareTagStrategies(sample.map((text) => text + ' #tag')),
                }),
        );
        console.log('TASKS_BENCH ' + JSON.stringify(results));
    }, 90000);
});

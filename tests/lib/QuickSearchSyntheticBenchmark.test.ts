import fs from 'node:fs';
import path from 'node:path';
import moment from 'moment';
import { prepareFuzzySearch } from 'obsidian';
import { Query } from '../../src/Query/Query';
import { SearchInfo } from '../../src/Query/SearchInfo';
import { Sort } from '../../src/Query/Sort/Sort';
import { DescriptionField } from '../../src/Query/Filter/DescriptionField';
import { TaskBuilder } from '../TestingTools/TaskBuilder';
import { QuickSearchTasksModal } from '../../src/ui/QuickSearchTasksModal';
import { QuickSearchTaskSearch, findTasksByDescription } from '../../src/lib/QuickSearchTasks';
import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { GlobalQuery } from '../../src/Config/GlobalQuery';

window.moment = moment;

function measure(operation: () => void, iterations = 6): number[] {
    const samples: number[] = [];
    for (let index = 0; index < iterations; index++) {
        const start = performance.now();
        operation();
        samples.push(performance.now() - start);
    }
    return samples.sort((a, b) => a - b);
}

function percentile(samples: number[], p: number): number {
    const ordered = [...samples].sort((a, b) => a - b);
    return Number(ordered[Math.min(ordered.length - 1, Math.ceil(ordered.length * p) - 1)].toFixed(2));
}

function runTypingSequence(
    tasks: readonly ReturnType<TaskBuilder['build']>[],
    queries: string[],
    reuseSearcher: boolean,
) {
    const reusedSearcher = reuseSearcher ? new QuickSearchTaskSearch() : undefined;
    const samplesMs: number[] = [];
    const resultOrder: string[][] = [];

    for (const query of queries) {
        const start = performance.now();
        const searcher = reusedSearcher ?? new QuickSearchTaskSearch();
        const results = searcher.search(tasks, query).results;
        samplesMs.push(performance.now() - start);
        resultOrder.push(results.map(({ task }) => `${task.path}:${task.lineNumber}:${task.description}`));
    }

    return {
        samplesMs,
        resultOrder,
        totalMs: samplesMs.reduce((total, sample) => total + sample, 0),
        tasksReference: tasks,
    };
}

function summarizeSamples(samples: number[]): { count: number; p50: number; p95: number; max: number } {
    return {
        count: samples.length,
        p50: percentile(samples, 0.5),
        p95: percentile(samples, 0.95),
        max: Number(Math.max(...samples).toFixed(2)),
    };
}

describe.skipIf(process.env.TASKS_QUICK_SEARCH_BENCHMARK !== '1')('synthetic Quick Search benchmark', () => {
    afterEach(() => {
        GlobalQuery.getInstance().reset();
        resetSettings();
    });

    it('measures modal construction, typing, and query refresh on a 10k-task index', () => {
        const tasks = Array.from({ length: 10_000 }, (_, index) =>
            new TaskBuilder()
                .description(
                    index % 10 === 0
                        ? `Review release notes for project ${index}`
                        : `Prepare work item ${index} for the next milestone`,
                )
                .path(`Projects/${String(index).padStart(5, '0')}.md`)
                .lineNumber(index % 100)
                .build(),
        );

        const modalOpen = measure(() => {
            const modal = new QuickSearchTasksModal(
                {} as any,
                () => tasks,
                async () => {},
            );
            modal.open();
            modal.close();
        });
        const typing = measure(() => {
            findTasksByDescription(tasks, 'release notes');
        });
        const incrementalQueries = [
            'r',
            're',
            'rel',
            'rele',
            'relea',
            'releas',
            'release',
            'release ',
            'release n',
            'release no',
            'release not',
            'release note',
            'release notes',
        ];
        const typingSequence: number[] = [];
        for (let round = 0; round < 2; round++) {
            const searcher = new QuickSearchTaskSearch();
            for (const query of incrementalQueries) {
                const start = performance.now();
                searcher.search(tasks, query);
                typingSequence.push(performance.now() - start);
            }
        }

        // Compare a fresh search helper per key event with one reused helper. Both modes receive the
        // same frozen task array and query sequence; every corresponding result order must match.
        updateSettings({ quickSearch: { fuzzyMatching: false } });
        const controlledTasks = Object.freeze([...tasks]);
        const controlledQueries = ['r', 're', 'rel', 'release', 'release n', 'release notes'];
        const warmupRounds = 2;
        const measuredRounds = 10;
        for (let round = 0; round < warmupRounds; round++) {
            runTypingSequence(controlledTasks, controlledQueries, false);
            runTypingSequence(controlledTasks, controlledQueries, true);
        }

        const coldSamplesByRound: number[][] = [];
        const reusedSamplesByRound: number[][] = [];
        const coldSequenceTotals: number[] = [];
        const reusedSequenceTotals: number[] = [];
        let checkedResultOrderMatches = true;
        let sameDatasetReference = true;
        for (let round = 0; round < measuredRounds; round++) {
            const coldFirst = round % 2 === 0;
            const first = runTypingSequence(controlledTasks, controlledQueries, !coldFirst);
            const second = runTypingSequence(controlledTasks, controlledQueries, coldFirst);
            const cold = coldFirst ? first : second;
            const reused = coldFirst ? second : first;
            checkedResultOrderMatches =
                checkedResultOrderMatches && JSON.stringify(reused.resultOrder) === JSON.stringify(cold.resultOrder);
            sameDatasetReference = sameDatasetReference && cold.tasksReference === reused.tasksReference;
            coldSamplesByRound.push(cold.samplesMs);
            reusedSamplesByRound.push(reused.samplesMs);
            coldSequenceTotals.push(cold.totalMs);
            reusedSequenceTotals.push(reused.totalMs);
        }
        expect(checkedResultOrderMatches).toBe(true);
        expect(sameDatasetReference).toBe(true);
        const pairedSequenceDeltas = coldSequenceTotals.map((cold, index) => cold - reusedSequenceTotals[index]);
        const pairedSequenceSpeedups = coldSequenceTotals.map((cold, index) => cold / reusedSequenceTotals[index]);
        const controlledTypingComparison = {
            mode: 'substring',
            taskCount: controlledTasks.length,
            datasetArrayFrozen: Object.isFrozen(controlledTasks),
            sameDatasetReference,
            querySequence: controlledQueries,
            warmupRounds,
            measuredRounds,
            resultOrderMatchesForEveryRound: checkedResultOrderMatches,
            coldPerKeystroke: {
                perKeystroke: summarizeSamples(coldSamplesByRound.flat()),
                sequenceTotal: summarizeSamples(coldSequenceTotals),
            },
            reusedSearcher: {
                perKeystroke: summarizeSamples(reusedSamplesByRound.flat()),
                sequenceTotal: summarizeSamples(reusedSequenceTotals),
            },
            pairedSequenceDeltaMs: summarizeSamples(pairedSequenceDeltas),
            pairedSequenceSpeedup: summarizeSamples(pairedSequenceSpeedups),
            rawSamples: {
                sequenceTotalsMs: { coldPerKeystroke: coldSequenceTotals, reusedSearcher: reusedSequenceTotals },
                perQueryMs: controlledQueries.map((query, queryIndex) => ({
                    query,
                    coldPerKeystroke: coldSamplesByRound.map((round) => round[queryIndex]),
                    reusedSearcher: reusedSamplesByRound.map((round) => round[queryIndex]),
                })),
            },
        };
        const substringTyping = measure(() => {
            findTasksByDescription(tasks, 'release notes');
        });
        resetSettings();
        const refresh = measure(() => {
            new Query('description includes release').applyQueryToTasks(tasks);
        });
        const matchingTasks = tasks.filter((task) =>
            task.descriptionWithoutTags.toLowerCase().includes('release notes'),
        );
        const searchInfoConstruction = measure(() => SearchInfo.fromAllTasks([...tasks]));
        const descriptionScan = measure(() => {
            tasks.filter((task) => task.descriptionWithoutTags.toLowerCase().includes('release notes'));
        });
        const fuzzyMatcher = prepareFuzzySearch('release notes');
        const fuzzyMatcherScan = measure(() => {
            tasks.filter((task) => fuzzyMatcher(task.descriptionWithoutTags));
        });
        const normalDescriptionSort = measure(() => {
            Sort.by([new DescriptionField().createNormalSorter()], [...matchingTasks], SearchInfo.fromAllTasks(tasks));
        });

        const result = {
            createdAt: new Date().toISOString(),
            node: process.version,
            taskCount: tasks.length,
            note: 'Synthetic source-only measurement; modal opening measures the command callback construction in the jsdom mock, not native Obsidian window rendering.',
            timingsMs: {
                quickSearchOpenProxy: { p50: percentile(modalOpen, 0.5), p95: percentile(modalOpen, 0.95) },
                typing: { p50: percentile(typing, 0.5), p95: percentile(typing, 0.95) },
                typingSequence: {
                    keyEvents: typingSequence.length,
                    p50: percentile(typingSequence, 0.5),
                    p95: percentile(typingSequence, 0.95),
                    total: Number(typingSequence.reduce((sum, sample) => sum + sample, 0).toFixed(2)),
                },
                substringTyping: { p50: percentile(substringTyping, 0.5), p95: percentile(substringTyping, 0.95) },
                queryRefresh: { p50: percentile(refresh, 0.5), p95: percentile(refresh, 0.95) },
                searchInfoConstruction: {
                    p50: percentile(searchInfoConstruction, 0.5),
                    p95: percentile(searchInfoConstruction, 0.95),
                },
                descriptionScan: { p50: percentile(descriptionScan, 0.5), p95: percentile(descriptionScan, 0.95) },
                fuzzyMatcherScan: { p50: percentile(fuzzyMatcherScan, 0.5), p95: percentile(fuzzyMatcherScan, 0.95) },
                normalDescriptionSort: {
                    p50: percentile(normalDescriptionSort, 0.5),
                    p95: percentile(normalDescriptionSort, 0.95),
                },
            },
            controlledTypingComparison,
            matchCount: matchingTasks.length,
        };
        const auditPath = path.resolve(process.cwd(), 'audit/T18-quick-search-after.json');
        fs.mkdirSync(path.dirname(auditPath), { recursive: true });
        fs.writeFileSync(auditPath, `${JSON.stringify(result, null, 2)}\n`);
        console.log(JSON.stringify(result));
    }, 120_000);
});

/**
 * @fileoverview Non-UI parts of the Quick Search command implementation.
 * See also `src/ui/QuickSearchTasksModal.ts`.
 */

import { prepareFuzzySearch } from 'obsidian';
import { getSettings } from '../Config/Settings';
import type { Task } from '../Task/Task';
import { GlobalQuery } from '../Config/GlobalQuery';
import { SearchInfo } from '../Query/SearchInfo';
import type { Filter } from '../Query/Filter/Filter';
import { TasksFile } from '../Scripting/TasksFile';
import { DescriptionField } from '../Query/Filter/DescriptionField';
import { Sort } from '../Query/Sort/Sort';

interface TaskDescriptionMatch {
    score: number;
}

type TaskDescriptionMatcher = (description: string) => TaskDescriptionMatch | null;

interface ScoredTaskMatch {
    task: Task;
    score: number;
    inWorkingScope: boolean;
}

export interface QuickSearchTaskResult {
    task: Task;
    outsideWorkingScope: boolean;
}

export interface QuickSearchSearchResult {
    results: QuickSearchTaskResult[];
    globalQueryError?: string;
}

/**
 * Finds and returns tasks that match a given description query.
 *
 * The actual search behaviour depends on the global values of these settings:
 * - Settings.quickSearch
 * - Settings.globalQuery
 * - Settings.presets
 *
 * @param {readonly Task[]} tasks - A list of tasks to be searched.
 * @param {string} query - The description query to search for within the tasks.
 * @return {Task[]} An array of tasks that match the given query, sorted accordingly.
 */
export function findTasksByDescription(tasks: readonly Task[], query: string): Task[] {
    return new QuickSearchTaskSearch().search(tasks, query).results.map((result) => result.task);
}

/**
 * Stateful search helper used by the Quick Search modal. Substring matches only become more restrictive
 * as a case-insensitive query prefix grows, so the next input event can reuse the previous candidates.
 */
export class QuickSearchTaskSearch {
    private previousTasks: readonly Task[] | undefined;
    private previousQuery = '';
    private previousScopeKey = '';
    private previousMatches: Task[] = [];
    private previousInfo?: SearchInfo;

    public search(tasks: readonly Task[], query: string): QuickSearchSearchResult {
        const settings = getSettings();
        const { fuzzyMatching, includeCompleted, wholeIndex } = settings.quickSearch;
        const globalQuery = getGlobalQuery();
        const scopeKey = JSON.stringify([
            wholeIndex,
            includeCompleted,
            fuzzyMatching,
            globalQuery.source,
            settings.presets,
        ]);
        const normalizedQuery = query.trim().toLowerCase();
        if (normalizedQuery === '') {
            this.reset();
            return {
                results: [],
                globalQueryError: globalQuery.error,
            };
        }

        if (fuzzyMatching) {
            // Fuzzy matching is not covered by the prefix-reuse assumption used here.
            this.reset();
        }

        const lowerCaseQuery = query.toLowerCase();
        const canReusePreviousMatches =
            !fuzzyMatching &&
            this.previousTasks === tasks &&
            this.previousScopeKey === scopeKey &&
            this.previousQuery !== '' &&
            lowerCaseQuery.startsWith(this.previousQuery);
        const candidates = canReusePreviousMatches ? this.previousMatches : tasks;
        const matchDescription = createDescriptionMatcher(query, fuzzyMatching);
        const searchInfo =
            canReusePreviousMatches && this.previousInfo
                ? this.previousInfo
                : new SearchInfo(undefined, tasks as Task[]);
        const matches = findTaskMatches(
            candidates,
            searchInfo,
            matchDescription,
            includeCompleted,
            globalQuery.filters,
            wholeIndex,
        );

        if (!fuzzyMatching) {
            this.previousTasks = tasks;
            this.previousInfo = searchInfo;
            this.previousQuery = lowerCaseQuery;
            this.previousScopeKey = scopeKey;
            this.previousMatches = matches.map((match) => match.task);
        }

        return {
            results: sortTaskMatches(matches, searchInfo).map((match) => ({
                task: match.task,
                outsideWorkingScope: wholeIndex && globalQuery.error === undefined && !match.inWorkingScope,
            })),
            globalQueryError: globalQuery.error,
        };
    }

    private reset(): void {
        this.previousTasks = undefined;
        this.previousInfo = undefined;
        this.previousQuery = '';
        this.previousScopeKey = '';
        this.previousMatches = [];
    }
}

// -----------------------------------------------------------------------
// Helper functions for checking eligibility, independent of query string.
// -----------------------------------------------------------------------

function getGlobalQuery(): { source: string; filters: Filter[]; error?: string } {
    // The placeholder presents mechanism results in an exception being thrown
    // if we do not provide a location for the query source file,
    // and the Global Query contains placeholder presets as {{preset.simple}}:
    //     Invalid Global Query: The query looks like it contains a placeholder, with "{{" and "}}"
    //     but no file path has been supplied, so cannot expand placeholder values.
    //     The query is:
    //     {{preset.simple}}
    // So we create a fake location for the query source file:
    const dummyTasksFile = new TasksFile('Dummy Path for Quick Search command.md');

    const query = GlobalQuery.getInstance().query(dummyTasksFile);
    if (query.error !== undefined) {
        // Silently ignore invalid Global Query
        return { source: query.source, filters: [], error: query.error };
    }
    return { source: query.source, filters: query.filters };
}

function taskMatchesGlobalQuery(globalQueryFilters: Filter[], task: Task, searchInfo: SearchInfo): boolean {
    if (globalQueryFilters.length === 0) {
        return true;
    }

    try {
        return globalQueryFilters.every((filter) => filter.filterFunction(task, searchInfo));
    } catch {
        // Silently ignore search-time errors from Global Query - just include the task in the search results
        return true;
    }
}

// -----------------------------------------------------------------------
// Helper functions for filtering on the query string.
// -----------------------------------------------------------------------

function createDescriptionMatcher(query: string, fuzzyMatching: boolean): TaskDescriptionMatcher {
    if (fuzzyMatching) {
        return prepareFuzzySearch(query);
    }

    const normalizedQuery = query.toLowerCase();
    return (description: string) => (description.toLowerCase().includes(normalizedQuery) ? { score: 0 } : null);
}

function findTaskMatches(
    tasks: readonly Task[],
    searchInfo: SearchInfo,
    matchDescription: TaskDescriptionMatcher,
    includeCompleted: boolean,
    globalQueryFilters: Filter[],
    wholeIndex: boolean,
): ScoredTaskMatch[] {
    const matches: ScoredTaskMatch[] = [];
    for (const task of tasks) {
        if (!includeCompleted && task.isDone) {
            continue;
        }
        const match = matchDescription(task.descriptionWithoutTags);
        if (match === null) {
            continue;
        }
        const inWorkingScope = taskMatchesGlobalQuery(globalQueryFilters, task, searchInfo);
        if (wholeIndex || inWorkingScope) {
            matches.push({ task, score: match.score, inWorkingScope });
        }
    }

    return matches;
}

// -----------------------------------------------------------------------
// Helper functions for sorting the candidate tasks.
// -----------------------------------------------------------------------

function sortTaskMatches(matches: ScoredTaskMatch[], searchInfo: SearchInfo): ScoredTaskMatch[] {
    // Keep the existing ordering: fuzzy score first, then description, then the default Tasks order.
    // Combining those comparisons avoids sorting once to build an order map and then sorting again by score.
    const keys = new Map<Task, string>();
    const key = (task: Task) => {
        let value = keys.get(task);
        if (value === undefined) {
            value = DescriptionField.cleanDescription(task.description);
            keys.set(task, value);
        }
        return value;
    };
    const collator = new Intl.Collator(undefined, { numeric: true });
    const comparators = [
        (a: Task, b: Task) => collator.compare(key(a), key(b)),
        ...Sort.defaultSorters().map((sorter) => sorter.comparator),
    ];
    return matches.sort((a, b) => {
        const scoreOrder = b.score - a.score;
        if (scoreOrder !== 0 && !Number.isNaN(scoreOrder)) {
            return scoreOrder;
        }
        for (const comparator of comparators) {
            const result = comparator(a.task, b.task, searchInfo);
            if (result !== 0) {
                return result;
            }
        }
        return 0;
    });
}

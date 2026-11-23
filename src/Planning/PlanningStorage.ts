import type { LocalStorageProvider } from '../Config/LocalStorageProvider';
import {
    type PeriodicReview,
    type PlanningState,
    type ReviewScope,
    createEmptyPlanningState,
    isIsoDate,
} from './PlanningService';

export const PLANNING_STORAGE_KEY = 'obsidian-tasks:planning:v1';

/**
 * Stores planning data in Obsidian's vault-local storage, separate from the
 * Tasks plugin's settings object.
 */
export class PlanningStorage {
    constructor(private readonly storage: LocalStorageProvider) {}

    public load(): PlanningState {
        const storedValue = this.storage.load(PLANNING_STORAGE_KEY);
        const decodedValue = decodeStorageValue(storedValue);
        if (!isRecord(decodedValue) || decodedValue.version !== 1 || !Array.isArray(decodedValue.reviews)) {
            return createEmptyPlanningState();
        }

        return {
            version: 1,
            reviews: decodedValue.reviews
                .map(parseReview)
                .filter((review): review is PeriodicReview => review !== null),
        };
    }

    public save(state: PlanningState): void {
        this.storage.save(PLANNING_STORAGE_KEY, {
            version: 1,
            reviews: state.reviews.map((review) => ({
                ...review,
                scope: { ...review.scope },
            })),
        });
    }
}

function decodeStorageValue(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value) as unknown;
    } catch {
        return null;
    }
}

function parseReview(value: unknown): PeriodicReview | null {
    if (!isRecord(value)) return null;
    const { id, name, interval, nextDate, lastCompletedDate, scope } = value;
    if (
        typeof id !== 'string' ||
        typeof name !== 'string' ||
        typeof interval !== 'string' ||
        !isIsoDate(nextDate) ||
        !(lastCompletedDate === null || isIsoDate(lastCompletedDate))
    ) {
        return null;
    }
    const parsedScope = parseScope(scope);
    if (!parsedScope) return null;
    return {
        id,
        name,
        interval,
        nextDate,
        lastCompletedDate,
        scope: parsedScope,
    };
}

function parseScope(value: unknown): ReviewScope | null {
    if (!isRecord(value) || typeof value.kind !== 'string' || typeof value.value !== 'string') return null;
    if (value.kind === 'folder' || value.kind === 'tag') {
        return { kind: value.kind, value: value.value };
    }
    if (value.kind === 'query' && typeof value.path === 'string' && typeof value.label === 'string') {
        return {
            kind: 'query',
            value: value.value,
            path: value.path,
            label: value.label,
        };
    }
    return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

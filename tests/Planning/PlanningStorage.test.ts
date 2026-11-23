import moment from 'moment';
import { InMemoryLocalStorageProvider } from '../../src/Config/InMemoryLocalStorageProvider';
import { createEmptyPlanningState, createReview } from '../../src/Planning/PlanningService';
import { PLANNING_STORAGE_KEY, PlanningStorage } from '../../src/Planning/PlanningStorage';

window.moment = moment;

describe('PlanningStorage', () => {
    it('persists review definitions separately from the Tasks settings object', () => {
        const localStorage = new InMemoryLocalStorageProvider();
        const storage = new PlanningStorage(localStorage);
        const review = createReview({
            name: 'Weekly project review',
            scope: { kind: 'folder', value: 'Projects' },
            interval: 'every week',
            firstDate: '2025-03-01',
            id: 'weekly-review',
        })!;

        storage.save({ version: 1, reviews: [review] });

        expect(localStorage.load(PLANNING_STORAGE_KEY)).toEqual({ version: 1, reviews: [review] });
        expect(new PlanningStorage(localStorage).load()).toEqual({ version: 1, reviews: [review] });
        expect(localStorage.load('obsidian-tasks-settings')).toBeNull();
    });

    it('returns empty state for malformed local data and drops malformed review rows', () => {
        const localStorage = new InMemoryLocalStorageProvider();
        const storage = new PlanningStorage(localStorage);
        localStorage.save(PLANNING_STORAGE_KEY, '{"version":1,"reviews":[{"id":"bad"}]}');

        expect(storage.load()).toEqual(createEmptyPlanningState());

        localStorage.save(PLANNING_STORAGE_KEY, {
            version: 1,
            reviews: [
                {
                    id: 'good',
                    name: 'Tag review',
                    scope: { kind: 'tag', value: '#work' },
                    interval: 'every month',
                    nextDate: '2025-03-01',
                    lastCompletedDate: null,
                },
                { id: 'bad', name: 'Broken', nextDate: 'yesterday' },
            ],
        });
        expect(storage.load().reviews).toHaveLength(1);
        expect(storage.load().reviews[0].id).toBe('good');
    });
});

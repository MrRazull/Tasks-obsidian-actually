export type TaskDateRuleField = 'created' | 'start' | 'scheduled' | 'due';

export type DiaryDateMode = 'infer' | 'write';

/** Ordered by priority. The first matching rule with an action wins for each date field. */
export interface TaskDateRule {
    /** Vault-relative folder, or `*` to match every folder. */
    folder: string;
    /** Exact inline task tag, including `#`. */
    tag: string;
    /** Empty means this rule does not set the field; `none` explicitly leaves it empty. */
    created: string;
    start: string;
    scheduled: string;
    due: string;
}

export const DEFAULT_DIARY_DATE_MODE: DiaryDateMode = 'infer';

export function createEmptyTaskDateRule(): TaskDateRule {
    return { folder: '', tag: '', created: '', start: '', scheduled: '', due: '' };
}

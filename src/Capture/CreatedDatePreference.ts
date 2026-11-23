export const CREATED_DATE_NOTE_PROPERTY = 'tasks-created-date';

export type CreatedDateOverride = 'inherit' | 'enable' | 'disable';

export function readCreatedDateOverride(frontmatter: Record<string, unknown> | undefined): CreatedDateOverride {
    const value = frontmatter?.[CREATED_DATE_NOTE_PROPERTY];
    return value === 'enable' || value === 'disable' ? value : 'inherit';
}

export function isCreatedDateEnabled(
    globalSetting: boolean,
    frontmatter: Record<string, unknown> | undefined,
): boolean {
    const override = readCreatedDateOverride(frontmatter);
    return override === 'enable' || (override === 'inherit' && globalSetting);
}

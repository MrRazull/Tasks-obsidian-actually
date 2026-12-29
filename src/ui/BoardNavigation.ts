import { type App, Notice } from 'obsidian';
import { i18n } from '../i18n/i18n';

interface CardNavigation {
    canOpen?(path: string, line: string): boolean;
    open?(path: string, line: string): Promise<boolean>;
    openWithResult?(path: string, line: string): Promise<boolean | null>;
    canLink?(path: string, line: string): boolean;
    link?(path: string, line: string, lineNumber: number): Promise<boolean>;
}

interface OptionalPlugins {
    plugins?: { plugins?: { 'obsidian-kanban'?: { cardNavigation?: CardNavigation } } };
}

export type BoardAction = 'open' | 'link';

export interface BoardSource {
    path: string;
    originalMarkdown: string;
    taskLocation: { sourceLineNumber: number };
}

function navigation(app: App): CardNavigation | undefined {
    return (app as OptionalPlugins).plugins?.plugins?.['obsidian-kanban']?.cardNavigation;
}

// Only ask about capabilities while rendering. Linking always requires a user action.
function availableAction(api: CardNavigation | undefined, task: BoardSource): BoardAction | undefined {
    if (typeof api?.canOpen === 'function' && api.canOpen(task.path, task.originalMarkdown)) {
        return typeof api.openWithResult === 'function' || typeof api.open === 'function' ? 'open' : undefined;
    }
    if (
        typeof api?.canLink === 'function' &&
        typeof api.link === 'function' &&
        api.canLink(task.path, task.originalMarkdown)
    ) {
        return 'link';
    }
}

export function boardActionFor(app: App, task: BoardSource): BoardAction | undefined {
    try {
        return availableAction(navigation(app), task);
    } catch {
        return undefined;
    }
}

export function boardActionLabel(action: BoardAction): string {
    return action === 'open' ? i18n.t('quickSearch.showOnBoard') : i18n.t('quickSearch.linkToBoard');
}

export function canShowOnBoard(app: App, task: BoardSource): boolean {
    return boardActionFor(app, task) === 'open';
}

export function showOnBoard(app: App, task: BoardSource): Promise<boolean> {
    return runBoardAction(app, task, 'open');
}

export async function runBoardAction(app: App, task: BoardSource, action: BoardAction): Promise<boolean> {
    try {
        const api = navigation(app);
        // Never reinterpret an old button as permission to perform another action.
        if (availableAction(api, task) === action) {
            if (action === 'link' && api?.link) {
                // A cancelled board/lane picker is not an error.
                return await api.link(task.path, task.originalMarkdown, task.taskLocation.sourceLineNumber);
            }
            if (action === 'open' && api) {
                // A dismissed board chooser is neither a failed navigation nor a reason to retry via open().
                const opened =
                    typeof api.openWithResult === 'function'
                        ? await api.openWithResult(task.path, task.originalMarkdown)
                        : await api.open?.(task.path, task.originalMarkdown);
                if (opened === null) return false;
                if (opened) return true;
            }
        }
    } catch {
        // Kanban may be unloaded while the picker is open.
    }
    new Notice(action === 'open' ? i18n.t('quickSearch.sourceUncertain') : i18n.t('quickSearch.linkFailed'));
    return false;
}

export async function runBoardButton(
    button: HTMLButtonElement,
    app: App,
    task: BoardSource,
    action: BoardAction,
    onSuccess: () => void,
): Promise<void> {
    if (button.disabled) return;
    button.disabled = true;
    if (await runBoardAction(app, task, action)) {
        onSuccess();
        return;
    }
    button.disabled = false;
    const doc = button.ownerDocument;
    if (button.isConnected && doc.activeElement === doc.body) button.focus({ preventScroll: true });
}

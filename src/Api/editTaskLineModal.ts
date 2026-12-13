import type { App } from 'obsidian';
import type { Task } from '../Task/Task';
import { taskFromLine } from '../Commands/CreateOrEditTaskParser';
import { TaskModal } from '../Obsidian/TaskModal';
import { DateFallback } from '../DateTime/DateFallback';

/**
 * Opens the Tasks UI and returns the Markdown string for the task entered.
 * If the optional Markdown string for a task is passed, the form will be
 * populated with that task's properties.
 *
 * @param app - The Obsidian App
 * @param taskLine - Markdown string of the task to edit.
 * @param allTasks - An array of all tasks, used to populate the modal dependencies fields
 * @param onSaveSettings - function to save the plugin settings
 *
 * @returns {Promise<string>} A promise that contains the Markdown string for the task entered or
 * an empty string, if data entry was cancelled.
 */
export function editTaskLineModal(
    app: App,
    taskLine: string,
    allTasks: Task[],
    onSaveSettings: () => Promise<void>,
    options: { allowDependencyEdits?: boolean; sourcePath?: string } = {},
): Promise<string> {
    let resolvePromise: (input: string) => void;
    const waitForClose = new Promise<string>((resolve, _) => {
        resolvePromise = resolve;
    });

    const onSubmit = (updatedTasks: Task[]): void => {
        const line = DateFallback.removeInferredStatusIfNeeded(task, updatedTasks)
            .map((updated) => updated.toFileLineString())
            .join('\n');
        resolvePromise(line);
    };

    const onCancel = (): void => {
        resolvePromise('');
    };

    const task = taskFromLine({ line: taskLine ?? '', path: options.sourcePath ?? '' });
    const taskModal = new TaskModal({
        app,
        task,
        onSaveSettings,
        onSubmit,
        onCancel,
        allTasks,
        allowDependencyEdits: options.allowDependencyEdits ?? false,
    });

    taskModal.open();
    return waitForClose;
}

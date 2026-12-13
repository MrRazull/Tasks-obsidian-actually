import type TasksPlugin from '../main';
import { toggleLine } from '../Commands/ToggleDone';
import { createTaskLineModal } from './createTaskLineModal';
import type { TasksApiV1 } from './TasksApiV1';
import { editTaskLineModal } from './editTaskLineModal';
import { getTaskContext } from './getTaskContext';

/**
 * Factory method for API v1
 *
 * @param plugin - Tasks Plugin instance
 */
export const tasksApiV1 = (plugin: TasksPlugin): TasksApiV1 => {
    const app = plugin.app;
    const onSaveSettings = async () => await plugin.saveSettings();

    return {
        getTaskContext: (path, line, blockId) => getTaskContext(app, plugin.getTasks(), path, line, blockId),
        createTaskLineModal: (): Promise<string> => {
            return createTaskLineModal(app, plugin.getTasks(), onSaveSettings);
        },
        editTaskLineModal: (taskLine, context): Promise<string> => {
            if (context?.sourcePath) {
                return editTaskLineModal(app, taskLine, plugin.getTasks(), onSaveSettings, {
                    sourcePath: context.sourcePath,
                });
            }
            return editTaskLineModal(app, taskLine, plugin.getTasks(), onSaveSettings);
        },
        executeToggleTaskDoneCommand: (line: string, path: string) => toggleLine(line, path).text,
    };
};

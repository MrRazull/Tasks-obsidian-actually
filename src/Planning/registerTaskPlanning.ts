import type { Plugin } from 'obsidian';
import { type TaskPlanningHost, openTaskPlanningModal } from './TaskPlanningModal';
import { planningText } from './locale';

export type TaskPlanningPlugin = Plugin & TaskPlanningHost;

export function registerTaskPlanning(plugin: TaskPlanningPlugin): void {
    plugin.addCommand({
        id: 'open-task-planning',
        name: planningText('title'),
        icon: 'calendar-days',
        callback: () => openTaskPlanningModal(plugin),
    });
}

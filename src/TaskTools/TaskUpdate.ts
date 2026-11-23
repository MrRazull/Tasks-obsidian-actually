import { Task } from '../Task/Task';

/** Adds plain text to the task description before the serializer writes metadata and the block anchor. */
export function taskWithAppendedUpdate(task: Task, update: string): Task {
    const singleLineUpdate = update
        .replace(/[\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!singleLineUpdate) {
        throw new Error('Enter an update before continuing.');
    }

    const description = task.description.trimEnd();
    return new Task({
        ...task,
        description: description ? `${description} ${singleLineUpdate}` : singleLineUpdate,
    });
}

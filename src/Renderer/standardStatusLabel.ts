import { i18n } from '../i18n/i18n';
import type { Status } from '../Statuses/Status';
import { StatusType } from '../Statuses/StatusConfiguration';

/** Display-only translations. Preserve the user's names even if one of the default symbols is reused. */
export function standardStatusLabel(status: Pick<Status, 'symbol' | 'name' | 'type'>): string {
    if (status.symbol === ' ' && status.type === StatusType.TODO && status.name === 'Todo')
        return i18n.t('taskEditor.standardStatus.todo');
    if (status.symbol === 'x' && status.type === StatusType.DONE && status.name === 'Done')
        return i18n.t('taskEditor.standardStatus.done');
    if (status.symbol === '/' && status.type === StatusType.IN_PROGRESS && status.name === 'In Progress')
        return i18n.t('taskEditor.standardStatus.inProgress');
    if (status.symbol === '-' && status.type === StatusType.CANCELLED && status.name === 'Cancelled')
        return i18n.t('taskEditor.standardStatus.cancelled');
    return status.name;
}

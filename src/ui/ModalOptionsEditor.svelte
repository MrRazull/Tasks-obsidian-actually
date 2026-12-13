<script lang="ts">
    import { defaultEditModalShowSettings, type EditModalShowSettings } from '../Config/EditModalShowSettings';
    import { getSettings } from '../Config/Settings';
    import { i18n } from '../i18n/i18n';
    import { settingsStore } from './SettingsStore';

    export let onSave: () => void | Promise<void>;
    export let onClose: () => void;

    type Field = keyof EditModalShowSettings;
    const groups: { title: string; fields: Field[] }[] = [
        { title: i18n.t('taskEditor.fieldOptions.dates'), fields: ['scheduled', 'due', 'start'] },
        { title: i18n.t('taskEditor.fieldOptions.details'), fields: ['priority', 'status', 'recurrence'] },
        { title: i18n.t('taskEditor.linksGroup'), fields: ['before_this', 'after_this'] },
        { title: i18n.t('taskEditor.historyGroup'), fields: ['created', 'done', 'cancelled'] },
    ];
    const labels: Record<Field, string> = {
        scheduled: i18n.t('taskFields.scheduled'),
        due: i18n.t('taskFields.due'),
        start: i18n.t('taskFields.start'),
        priority: i18n.t('taskEditor.priority'),
        status: i18n.t('taskEditor.status'),
        recurrence: i18n.t('taskEditor.draftFields.recurrence'),
        before_this: i18n.t('taskEditor.dependencies.before'),
        after_this: i18n.t('taskEditor.dependencies.after'),
        created: i18n.t('taskEditor.draftFields.created'),
        done: i18n.t('taskEditor.draftFields.done'),
        cancelled: i18n.t('taskEditor.draftFields.cancelled'),
    };

    let options: EditModalShowSettings = { ...defaultEditModalShowSettings, ...getSettings().isShownInEditModal };
    let saving = false;
    let failed = false;

    async function apply() {
        if (saving) return;
        failed = false;
        saving = true;
        const previous = getSettings().isShownInEditModal;
        const selected = { ...options };
        // Other settings can change while the edit form is open.
        settingsStore.set({ ...getSettings(), isShownInEditModal: selected });
        try {
            await onSave();
            onClose();
        } catch {
            if (getSettings().isShownInEditModal === selected) {
                settingsStore.set({ ...getSettings(), isShownInEditModal: previous });
            }
            failed = true;
        } finally {
            saving = false;
        }
    }
</script>

<div class="tasks-options-modal">
    <p class="tasks-options-help">{i18n.t('taskEditor.fieldOptions.help')}</p>
    <div class="tasks-options-modal-checkboxes">
        {#each groups as group}
            <fieldset disabled={saving}>
                <legend>{group.title}</legend>
                {#each group.fields as field}
                    <label>
                        <input type="checkbox" id={'tasks-visible-' + field} bind:checked={options[field]} />
                        <span>{labels[field]}</span>
                    </label>
                {/each}
            </fieldset>
        {/each}
    </div>
    {#if failed}
        <p role="alert" class="tasks-options-error">{i18n.t('taskEditor.fieldOptions.saveFailed')}</p>
    {/if}
    <div class="tasks-options-modal-footer">
        <button type="button" class="mod-cta" disabled={saving} on:click={apply}>{i18n.t('taskEditor.fieldOptions.apply')}</button>
        <button type="button" disabled={saving} on:click={onClose}>{i18n.t('common.cancel')}</button>
    </div>
</div>

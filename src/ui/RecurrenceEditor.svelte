<script lang="ts">
    import { TASK_FORMATS } from '../Config/Settings';
    import { i18n } from '../i18n/i18n';
    import type { EditableTask, RecurrenceValidationStatus } from './EditableTask';
    import { labelContentWithAccessKey } from './EditTaskHelpers';

    export let editableTask: EditableTask;
    export let isRecurrenceValid: boolean;
    export let accesskey: string | null;

    let parsedRecurrence: string;
    let status: RecurrenceValidationStatus;

    $: ({ parsedRecurrence, isRecurrenceValid, status } = editableTask.parseAndValidateRecurrence());

    const { recurrenceSymbol } = TASK_FORMATS.tasksPluginEmoji.taskSerializer.symbols;
</script>

<label for="recurrence">{@html labelContentWithAccessKey(i18n.t('recurrenceEditor.label'), accesskey)}</label>
<!-- svelte-ignore a11y-accesskey -->
<input
    bind:value={editableTask.recurrenceRule}
    id="recurrence"
    type="text"
    class:tasks-modal-error={!isRecurrenceValid}
    class="tasks-modal-date-input"
    aria-describedby="recurrence-help recurrence-preview"
    aria-invalid={!isRecurrenceValid}
    placeholder="every week when done"
    {accesskey}
/>
<div id="recurrence-help" class="tasks-modal-recurrence-example">{i18n.t('recurrenceEditor.example')}</div>
<code
    id="recurrence-preview"
    class="tasks-modal-parsed-date tasks-modal-recurrence-preview"
    class:tasks-modal-recurrence-preview-error={!isRecurrenceValid}
    aria-live="polite"
    aria-atomic="true"
>
    {#if status === 'notRecurring'}
        {i18n.t('recurrenceEditor.notRecurring')}
    {:else if status === 'invalidRule'}
        {i18n.t('recurrenceEditor.invalidRule')}
    {:else if status === 'dateRequired'}
        {i18n.t('recurrenceEditor.dateRequired')}
    {:else}
        {recurrenceSymbol} {parsedRecurrence}
    {/if}
</code>

<style lang="scss">
    .tasks-modal-recurrence-example {
        grid-column: 2 / -1;
        grid-row: 2;
        color: var(--text-muted);
        font-size: var(--font-ui-smaller);
    }

    :global(.tasks-modal-optional-dates-section) .tasks-modal-recurrence-preview {
        grid-column: 3;
        grid-row: 1;
    }

    .tasks-modal-recurrence-preview-error {
        color: var(--text-error);
    }

    @media (max-width: 649px) {
        .tasks-modal-recurrence-example {
            grid-column: 1;
            grid-row: 3;
        }

        :global(.tasks-modal-optional-dates-section) .tasks-modal-recurrence-preview {
            grid-column: 1;
            grid-row: 4;
        }
    }
</style>

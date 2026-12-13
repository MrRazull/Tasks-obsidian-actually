<script lang="ts">
    import { doAutocomplete } from '../DateTime/DateAbbreviations';
    import { resolveTypedTaskDate } from '../DateTime/DateTools';
    import type { DateInputOrder } from '../DateTime/DateInputOrder';
    import { i18n } from '../i18n/i18n';
    import { TaskRegularExpressions } from '../Task/TaskRegularExpressions';
    import { labelContentWithAccessKey } from './EditTaskHelpers';

    export let id: 'start' | 'scheduled' | 'due' | 'done' | 'created' | 'cancelled';
    export let dateSymbol: string;
    export let date: string;
    export let isDateValid: boolean;
    export let forwardOnly: boolean;
    export let accesskey: string | null;
    export let dateInputOrder: DateInputOrder = 'month-first';
    export let dateReference: Date = new Date();

    // Use this for testing purposes only
    export let parsedDate: string = '';

    let pickedDate = '';
    let dateInput: HTMLInputElement;

    function clearDate() {
        date = '';
        dateInput.focus();
    }

    $: fieldLabel = ['due', 'scheduled', 'start'].includes(id)
        ? i18n.t(`taskFields.${id}`)
        : i18n.t(`taskEditor.draftFields.${id}`);
    $: showQuickDateActions = id === 'due' || id === 'scheduled';
    $: dateMessageId = `date-editor-message-${id}`;

    $: {
        const autocompletedDate = doAutocomplete(date);
        if (autocompletedDate !== date) {
            date = autocompletedDate;
        }
        const result = resolveTypedTaskDate(id, date, forwardOnly, dateInputOrder, dateReference);
        parsedDate = result.displayText;
        isDateValid = result.isValid;
        pickedDate = result.date?.format(TaskRegularExpressions.dateFormat) ?? '';
    }

    function setDateRelativeToToday(daysFromToday: number) {
        date = window.moment().add(daysFromToday, 'days').format(TaskRegularExpressions.dateFormat);
    }

    function onDatePicked(e: Event) {
        if (e.target === null) {
            return;
        }
        date = pickedDate;
    }

    // 'weekend' abbreviation omitted due to lack of space.
    const datePlaceholder = i18n.t('taskEditor.datePlaceholder');
</script>

<label for={id}>{@html labelContentWithAccessKey(fieldLabel, accesskey)}</label>
<!-- svelte-ignore a11y-accesskey -->
<input
    bind:value={date}
    bind:this={dateInput}
    {id}
    type="text"
    class:tasks-modal-error={!isDateValid}
    class="tasks-modal-date-input"
    placeholder={datePlaceholder}
    aria-invalid={!isDateValid}
    aria-describedby={!isDateValid ? dateMessageId : undefined}
    {accesskey}
/>

{#if isDateValid}
    <div class="tasks-modal-parsed-date">
        <input
            class="tasks-modal-date-editor-picker"
            type="date"
            bind:value={pickedDate}
            id={`date-editor-picker-${id}`}
            aria-label={i18n.t('taskEditor.calendarFor', { field: fieldLabel })}
            on:input={onDatePicked}
        />
    </div>
{:else}
    <code id={dateMessageId} class="tasks-modal-parsed-date">{dateSymbol} {@html parsedDate}</code>
{/if}

{#if showQuickDateActions}
    <div class="tasks-modal-date-quick-actions">
        <button
            class="tasks-modal-date-quick-action"
            data-date-quick-action="today"
            type="button"
            aria-label={i18n.t('taskEditor.todayFor', { field: fieldLabel })}
            on:click={() => setDateRelativeToToday(0)}
        >
            {i18n.t('taskEditor.today')}
        </button>
        <button
            class="tasks-modal-date-quick-action"
            data-date-quick-action="tomorrow"
            type="button"
            aria-label={i18n.t('taskEditor.tomorrowFor', { field: fieldLabel })}
            on:click={() => setDateRelativeToToday(1)}
        >
            {i18n.t('taskEditor.tomorrow')}
        </button>
        {#if date}
            <button
                type="button"
                class="tasks-modal-date-clear"
                on:click={clearDate}
                aria-label={i18n.t('taskEditor.clearDateFor', { field: fieldLabel })}
            >
                {i18n.t('taskEditor.clearDate')}
            </button>
        {/if}
    </div>
{/if}

<style>
    .tasks-modal-date-quick-actions {
        display: flex;
        align-items: center;
        gap: 0.25em;
    }

    .tasks-modal-date-quick-action {
        font-size: var(--font-ui-small);
        white-space: nowrap;
    }
</style>

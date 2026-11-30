<script lang="ts">
    import { onMount } from 'svelte';
    import { defaultEditModalShowSettings } from '../Config/EditModalShowSettings';
    import type { EditModalShowSettings } from '../Config/EditModalShowSettings';

    import { TASK_FORMATS, getSettings } from '../Config/Settings';
    import type { Status } from '../Statuses/Status';
    import { StatusType } from '../Statuses/StatusConfiguration';
    import type { Task } from '../Task/Task';
    import { i18n } from '../i18n/i18n';
    import { settingsStore } from './SettingsStore';
    import DateEditor from './DateEditor.svelte';
    import Dependency from './Dependency.svelte';
    import { EditableTask } from './EditableTask';
    import { focusOnceClearOfKeyboard, labelContentWithAccessKey } from './EditTaskHelpers';
    import PriorityEditor from './PriorityEditor.svelte';
    import RecurrenceEditor from './RecurrenceEditor.svelte';
    import StatusEditor from './StatusEditor.svelte';

    // These exported variables are passed in as props by TaskModal.onOpen():
    export let task: Task;
    export let onSubmit: (updatedTasks: Task[]) => void | Promise<void>;
    export let statusOptions: Status[];
    export let allTasks: Task[];
    export let allowDependencyEdits: boolean = true;
    export let submitLabel: string = 'Apply';
    export let onSubmittingChange: (isSubmitting: boolean) => void = () => {};

    const {
        // NEW_TASK_FIELD_EDIT_REQUIRED
        startDateSymbol,
        scheduledDateSymbol,
        dueDateSymbol,
        cancelledDateSymbol,
        createdDateSymbol,
        doneDateSymbol,
    } = TASK_FORMATS.tasksPluginEmoji.taskSerializer.symbols;

    let descriptionInput: HTMLTextAreaElement;

    let editableTask = EditableTask.fromTask(task, allTasks, allowDependencyEdits);

    let isDescriptionValid: boolean = true;

    let isCancelledDateValid: boolean = true;
    let isCreatedDateValid: boolean = true;
    let isDoneDateValid: boolean = true;
    let isDueDateValid: boolean = true;
    let isScheduledDateValid: boolean = true;
    let isStartDateValid: boolean = true;

    let isRecurrenceValid: boolean = true;

    let withAccessKeys: boolean = true;
    let formIsValid: boolean = true;
    let additionalFieldsOpen = false;
    let isSubmitting = false;

    let mountComplete = false;

    const countPopulatedOptionalFields = (shown: EditModalShowSettings, current: EditableTask): number =>
        [
            shown.priority && current.priority !== 'none',
            shown.recurrence && current.recurrenceRule.trim() !== '',
            shown.start && current.startDate.trim() !== '',
            allowDependencyEdits && shown.before_this && current.blockedBy.length > 0,
            allowDependencyEdits && shown.after_this && current.blocking.length > 0,
            shown.status && current.status.type !== StatusType.TODO,
            shown.created && current.createdDate.trim() !== '',
            shown.done && current.doneDate.trim() !== '',
            shown.cancelled && current.cancelledDate.trim() !== '',
        ].filter(Boolean).length;

    $: accesskey = (key: string) => (withAccessKeys ? key : null);
    $: formIsValid =
        isDueDateValid &&
        isRecurrenceValid &&
        isScheduledDateValid &&
        isStartDateValid &&
        isDescriptionValid &&
        isCancelledDateValid &&
        isCreatedDateValid &&
        isDoneDateValid;
    $: isDescriptionValid = editableTask.description.trim() !== '';

    $: isShownInEditModal = { ...defaultEditModalShowSettings, ...$settingsStore.isShownInEditModal };
    $: populatedOptionalFieldCount = countPopulatedOptionalFields(isShownInEditModal, editableTask);
    $: hasOptionalFields =
        isShownInEditModal.priority ||
        isShownInEditModal.recurrence ||
        isShownInEditModal.start ||
        (allowDependencyEdits && (isShownInEditModal.before_this || isShownInEditModal.after_this)) ||
        isShownInEditModal.status ||
        isShownInEditModal.created ||
        isShownInEditModal.done ||
        isShownInEditModal.cancelled;
    $: hasInvalidAdditionalField =
        (isShownInEditModal.recurrence && !isRecurrenceValid) ||
        (isShownInEditModal.start && !isStartDateValid) ||
        (isShownInEditModal.created && !isCreatedDateValid) ||
        (isShownInEditModal.done && !isDoneDateValid) ||
        (isShownInEditModal.cancelled && !isCancelledDateValid);

    // If a hidden-in-the-disclosure field is invalid, reveal it so Apply cannot
    // be disabled with no visible explanation or way to correct the value.
    $: if (hasInvalidAdditionalField) {
        additionalFieldsOpen = true;
    }

    onMount(() => {
        const settings = getSettings();
        settingsStore.set(settings);

        additionalFieldsOpen =
            additionalFieldsOpen ||
            hasInvalidAdditionalField ||
            countPopulatedOptionalFields(
                { ...defaultEditModalShowSettings, ...settings.isShownInEditModal, created: false },
                editableTask,
            ) > 0;

        const { provideAccessKeys } = settings;
        withAccessKeys = provideAccessKeys;

        mountComplete = true;

        // Put the cursor in the Description field, ready to type. On a phone this has to wait for
        // the modal to finish sliding up first, or the keyboard drags the form down with it
        focusOnceClearOfKeyboard(descriptionInput);
    });

    const _onClose = () => {
        onSubmit([]);
    };

    const _onDescriptionKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            if (formIsValid) _onSubmit();
        }
    };

    // this is called, when text is pasted or dropped into
    // the description field, to remove any linebreaks
    const _removeLinebreaksFromDescription = () => {
        // wrapped into a timer to run after the paste/drop event
        setTimeout(() => {
            editableTask.description = editableTask.description.replace(/[\r\n]+/g, ' ');
        }, 0);
    };

    const _onSubmit = async () => {
        if (!formIsValid || isSubmitting) return;

        isSubmitting = true;
        onSubmittingChange(true);
        try {
            const newTasks = await editableTask.applyEdits(task, allTasks);
            await onSubmit(newTasks);
        } finally {
            isSubmitting = false;
            onSubmittingChange(false);
        }
    };
</script>

<!--
Availability of access keys:
- A: Start
- B: Before this
- C: Created
- D: Due
- E: After this
- F: Only future dates
- G:
- H: High
- I: Highest
- J:
- K:
- L: Low
- M: Medium
- N: Normal
- O: Lowest
- P:
- Q:
- R: Recurs
- S: Scheduled
- T: Description
- U: Status
- V:
- W:
- X: Done
- Y:
- Z:
- -: Cancelled
-->

<form class="tasks-modal" on:submit|preventDefault={_onSubmit}>
    <!-- NEW_TASK_FIELD_EDIT_REQUIRED -->

    <section class="tasks-modal-description-section">
        <label for="description"
            >{@html labelContentWithAccessKey(i18n.t('taskEditor.description'), accesskey('t'))}</label
        >
        <!-- svelte-ignore a11y-accesskey -->
        <textarea
            bind:value={editableTask.description}
            bind:this={descriptionInput}
            id="description"
            class="tasks-modal-description"
            placeholder="Take out the trash"
            accesskey={accesskey('t')}
            on:keydown={_onDescriptionKeyDown}
            on:paste={_removeLinebreaksFromDescription}
            on:drop={_removeLinebreaksFromDescription}></textarea>
    </section>

    {#if isShownInEditModal.due || isShownInEditModal.scheduled}
        <section class="tasks-modal-primary-dates-section">
            <div class="tasks-modal-primary-dates-grid">
                {#if isShownInEditModal.scheduled}
                    <div class="tasks-modal-primary-date-field" data-task-field="scheduled">
                        <DateEditor
                            id="scheduled"
                            dateSymbol={scheduledDateSymbol}
                            bind:date={editableTask.scheduledDate}
                            bind:isDateValid={isScheduledDateValid}
                            forwardOnly={editableTask.forwardOnly}
                            dateInputOrder={editableTask.dateInputOrder}
                            dateReference={editableTask.dateReference}
                            accesskey={accesskey('s')}
                        />
                    </div>
                {/if}
                {#if isShownInEditModal.due}
                    <div class="tasks-modal-primary-date-field" data-task-field="due">
                        <DateEditor
                            id="due"
                            dateSymbol={dueDateSymbol}
                            bind:date={editableTask.dueDate}
                            bind:isDateValid={isDueDateValid}
                            forwardOnly={editableTask.forwardOnly}
                            dateInputOrder={editableTask.dateInputOrder}
                            dateReference={editableTask.dateReference}
                            accesskey={accesskey('d')}
                        />
                    </div>
                {/if}
            </div>
            {#if isShownInEditModal.due || isShownInEditModal.scheduled}
                <div class="future-dates-only" id="only-future-dates">
                    <label for="forwardOnly"
                        >{@html labelContentWithAccessKey(i18n.t('taskEditor.onlyFutureDates'), accesskey('f'))}</label
                    >
                    <!-- svelte-ignore a11y-accesskey -->
                    <input
                        bind:checked={editableTask.forwardOnly}
                        id="forwardOnly"
                        type="checkbox"
                        class="task-list-item-checkbox tasks-modal-checkbox"
                        accesskey={accesskey('f')}
                    />
                </div>
            {/if}
        </section>
    {/if}

    {#if hasOptionalFields}
        <details
            id="tasks-modal-additional-fields"
            class="tasks-modal-additional-fields"
            bind:open={additionalFieldsOpen}
        >
            <summary>
                <span>{i18n.t('taskEditor.additionalFields')}</span>
                {#if populatedOptionalFieldCount > 0 || hasInvalidAdditionalField}
                    <span class="tasks-modal-additional-fields-meta">
                        {#if populatedOptionalFieldCount > 0}
                            <span class="tasks-modal-additional-fields-count">
                                {i18n.t('taskEditor.filledFields', { count: populatedOptionalFieldCount })}
                            </span>
                        {/if}
                        {#if hasInvalidAdditionalField}
                            <span class="tasks-modal-additional-fields-error" role="status">
                                {i18n.t('taskEditor.invalidFields')}
                            </span>
                        {/if}
                    </span>
                {/if}
                <span class="tasks-modal-additional-fields-chevron" aria-hidden="true">›</span>
            </summary>

            <div class="tasks-modal-additional-fields-content">
                {#if isShownInEditModal.priority || isShownInEditModal.status}
                    <div class="tasks-modal-optional-controls">
                        {#if isShownInEditModal.priority}
                            <section class="tasks-modal-priority-section">
                                <PriorityEditor bind:priority={editableTask.priority} {withAccessKeys} />
                            </section>
                        {/if}
                        {#if isShownInEditModal.status}
                            <section class="tasks-modal-status-section">
                                <StatusEditor {task} bind:editableTask {statusOptions} accesskey={accesskey('u')} />
                            </section>
                        {/if}
                    </div>
                {/if}

                {#if isShownInEditModal.recurrence}
                    <section class="tasks-modal-optional-dates-section">
                        <RecurrenceEditor {editableTask} bind:isRecurrenceValid accesskey={accesskey('r')} />
                    </section>
                {/if}

                {#if isShownInEditModal.start}
                    <section class="tasks-modal-optional-dates-section">
                        <DateEditor
                            id="start"
                            dateSymbol={startDateSymbol}
                            bind:date={editableTask.startDate}
                            bind:isDateValid={isStartDateValid}
                            forwardOnly={editableTask.forwardOnly}
                                dateInputOrder={editableTask.dateInputOrder}
                                dateReference={editableTask.dateReference}
                            accesskey={accesskey('a')}
                        />
                    </section>
                {/if}

                {#if isShownInEditModal.start && !isShownInEditModal.due && !isShownInEditModal.scheduled}
                    <div class="future-dates-only" id="only-future-dates">
                        <label for="forwardOnly"
                            >{@html labelContentWithAccessKey('Only future dates:', accesskey('f'))}</label
                        >
                        <!-- svelte-ignore a11y-accesskey -->
                        <input
                            bind:checked={editableTask.forwardOnly}
                            id="forwardOnly"
                            type="checkbox"
                            class="task-list-item-checkbox tasks-modal-checkbox"
                            accesskey={accesskey('f')}
                        />
                    </div>
                {/if}

                {#if allowDependencyEdits && (isShownInEditModal.before_this || isShownInEditModal.after_this)}
                    <section class="tasks-modal-dependencies-section">
                        {#if allTasks.length > 0 && mountComplete}
                            {#if isShownInEditModal.before_this}
                                <Dependency
                                    id="before_this"
                                    type="blockedBy"
                                    labelText="Before this"
                                    {task}
                                    {editableTask}
                                    {allTasks}
                                    {_onDescriptionKeyDown}
                                    accesskey={accesskey('b')}
                                    placeholder="Search for tasks that the task being edited depends on..."
                                />
                            {/if}
                            {#if isShownInEditModal.after_this}
                                <Dependency
                                    id="after_this"
                                    type="blocking"
                                    labelText="After this"
                                    {task}
                                    {editableTask}
                                    {allTasks}
                                    {_onDescriptionKeyDown}
                                    accesskey={accesskey('e')}
                                    placeholder="Search for tasks that depend on this task being done..."
                                />
                            {/if}
                        {:else}
                            <div class="tasks-modal-dependencies-unavailable">
                                <i>Blocking and blocked by fields are disabled when vault tasks is empty</i>
                            </div>
                        {/if}
                    </section>
                {/if}

                {#if isShownInEditModal.created || isShownInEditModal.done || isShownInEditModal.cancelled}
                    <section class="tasks-modal-optional-dates-section">
                        {#if isShownInEditModal.created}
                            <DateEditor
                                id="created"
                                dateSymbol={createdDateSymbol}
                                bind:date={editableTask.createdDate}
                                bind:isDateValid={isCreatedDateValid}
                                forwardOnly={editableTask.forwardOnly}
                                dateInputOrder={editableTask.dateInputOrder}
                                dateReference={editableTask.dateReference}
                                accesskey={accesskey('c')}
                            />
                        {/if}
                        {#if isShownInEditModal.done}
                            <DateEditor
                                id="done"
                                dateSymbol={doneDateSymbol}
                                bind:date={editableTask.doneDate}
                                bind:isDateValid={isDoneDateValid}
                                forwardOnly={editableTask.forwardOnly}
                                dateInputOrder={editableTask.dateInputOrder}
                                dateReference={editableTask.dateReference}
                                accesskey={accesskey('x')}
                            />
                        {/if}
                        {#if isShownInEditModal.cancelled}
                            <DateEditor
                                id="cancelled"
                                dateSymbol={cancelledDateSymbol}
                                bind:date={editableTask.cancelledDate}
                                bind:isDateValid={isCancelledDateValid}
                                forwardOnly={editableTask.forwardOnly}
                                dateInputOrder={editableTask.dateInputOrder}
                                dateReference={editableTask.dateReference}
                                accesskey={accesskey('-')}
                            />
                        {/if}
                    </section>
                {/if}
            </div>
        </details>
    {/if}

    <!--
    The 'mousedown|preventDefault' below stops these buttons needing to be tapped
    twice on mobile.

    While a field has focus, TaskModal.scss adds up to 360px of padding below the
    modal content, so that the sticky button bar can be scrolled clear of the
    software keyboard. WebKit does not give a <button> focus when it is tapped, but
    it does blur the focused text field - so tapping Apply removes that padding
    mid-tap and moves the button bar by several hundred pixels. The button is then no
    longer under the finger, and the browser delivers the click to the <form> rather
    than to the button, making the first tap appear to do nothing.

    Cancelling the default action of 'mousedown' leaves focus where it is, so the
    padding stays and the buttons do not move while they are being tapped. It does
    not affect the click itself, nor keyboard activation.
    -->
    <section class="tasks-modal-button-section">
        <button disabled={!formIsValid || isSubmitting} type="submit" class="mod-cta" on:mousedown|preventDefault
            >{submitLabel}</button
        >
        <button disabled={isSubmitting} type="button" on:click={_onClose} on:mousedown|preventDefault
            >{i18n.t('taskEditor.cancel')}</button
        >
    </section>
</form>

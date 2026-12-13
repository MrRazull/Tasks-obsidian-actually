<script lang="ts">
    import { onMount, tick } from 'svelte';
    import type { TaskLineChange } from '../Obsidian/TaskLineChanges';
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
    import { accessKeyHints, focusOnceClearOfKeyboard, labelContentWithAccessKey } from './EditTaskHelpers';
    import PriorityEditor from './PriorityEditor.svelte';
    import RecurrenceEditor from './RecurrenceEditor.svelte';
    import StatusEditor from './StatusEditor.svelte';

    // These exported variables are passed in as props by TaskModal.onOpen():
    export let task: Task;
    export let previewDependencies = false;
    export let configureFields: (() => void) | undefined = undefined;
    export let onSubmit: (updatedTasks: Task[], links?: TaskLineChange[]) => void | false | Promise<void | false>;
    export let openConflictSource: (() => Promise<void>) | undefined = undefined;
    export let compareSource: (() => { original: string; current: string | undefined }) | undefined = undefined;
    export let saveLinks: ((changes: TaskLineChange[]) => Promise<() => Promise<void>>) | undefined = undefined;
    export let canSubmit: (() => boolean) | undefined = undefined;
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
    let linksOpen = false;
    let historyOpen = false;
    let isSubmitting = false;
    let sourceConflict = false;
    let conflictInfo: { original: string; current: string | undefined } | undefined;
    let conflictPanel: HTMLElement;
    let saveError = '';
    let manualReview = '';
    let recoveryFeedback = '';

    let mountComplete = false;

    const countPopulatedOptionalFields = (shown: EditModalShowSettings, current: EditableTask): number =>
        [
            shown.priority && current.priority !== 'none',
            shown.recurrence && current.recurrenceRule.trim() !== '',
            shown.start && current.startDate.trim() !== '',
            shown.status && current.status.type !== StatusType.TODO,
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
        isShownInEditModal.status ||
        isShownInEditModal.recurrence ||
        isShownInEditModal.start;
    $: hasLinks = allowDependencyEdits && (isShownInEditModal.before_this || isShownInEditModal.after_this);
    $: linkCount =
        (isShownInEditModal.before_this ? editableTask.blockedBy.length : 0) +
        (isShownInEditModal.after_this ? editableTask.blocking.length : 0);
    $: hasHistory = isShownInEditModal.created || isShownInEditModal.done || isShownInEditModal.cancelled;
    $: hasInvalidAdditionalField =
        (isShownInEditModal.recurrence && !isRecurrenceValid) || (isShownInEditModal.start && !isStartDateValid);
    $: historyInvalid =
        (isShownInEditModal.created && !isCreatedDateValid) ||
        (isShownInEditModal.done && !isDoneDateValid) ||
        (isShownInEditModal.cancelled && !isCancelledDateValid);
    $: historyUpdated =
        (isShownInEditModal.done && !!editableTask.doneDate) ||
        (isShownInEditModal.cancelled && !!editableTask.cancelledDate);
    $: if (hasInvalidAdditionalField) additionalFieldsOpen = true;
    $: if (historyInvalid || historyUpdated) historyOpen = true;

    // Keep controls mounted when collapsed. They retain drafts and validation, even
    // when the user has folded the section containing the first invalid field.
    async function focusFirstError() {
        const input = descriptionInput.form?.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (!input) return;
        const section = input.closest('details');
        if (section) section.open = true;
        await tick();
        input.focus();
        input.scrollIntoView?.({ block: 'center' });
    }

    onMount(() => {
        const settings = getSettings();
        settingsStore.set(settings);
        const shown = { ...defaultEditModalShowSettings, ...settings.isShownInEditModal };
        additionalFieldsOpen = hasInvalidAdditionalField || countPopulatedOptionalFields(shown, editableTask) > 0;
        linksOpen =
            !!(shown.before_this && editableTask.blockedBy.length) ||
            !!(shown.after_this && editableTask.blocking.length);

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
        if (!formIsValid || isSubmitting || manualReview) return;
        isSubmitting = true;
        onSubmittingChange(true);
        sourceConflict = false;
        saveError = '';
        recoveryFeedback = '';
        let undoLinks: (() => Promise<void>) | undefined;
        const links: TaskLineChange[] = [];
        try {
            if (canSubmit && !canSubmit()) {
                sourceConflict = true;
                return;
            }
            const newTasks = await editableTask.applyEdits(task, allTasks, links);
            if (links.length > 0 && !previewDependencies) {
                if (canSubmit && !canSubmit()) {
                    sourceConflict = true;
                    return;
                }
                if (!saveLinks) throw new Error('No dependency writer');
                undoLinks = await saveLinks(links);
            }
            const result = previewDependencies ? await onSubmit(newTasks, links) : await onSubmit(newTasks);
            if (result === false) sourceConflict = true;
        } catch (error) {
            saveError = i18n.t('taskEditor.saveFailed');
            if (error instanceof Error && error.message.includes('Some edits could not be reversed')) {
                manualReview = Array.from(new Set(links.map((link) => link.task.path))).join(', ');
            }
        } finally {
            if (sourceConflict || saveError) {
                if (undoLinks) {
                    try {
                        await undoLinks();
                    } catch {
                        manualReview = Array.from(new Set(links.map((link) => link.task.path))).join(', ');
                    }
                }
                conflictInfo = compareSource?.();
            }
            isSubmitting = false;
            onSubmittingChange(false);
            if (sourceConflict || saveError) {
                await tick();
                conflictPanel?.focus();
            }
        }
    };

    const recoverDraft = async (openSource?: () => Promise<void>) => {
        if (isSubmitting) return;
        isSubmitting = true;
        onSubmittingChange(true);
        recoveryFeedback = '';

        let copied = false;
        let opened = false;
        try {
            await navigator.clipboard.writeText(editableTask.toDraftMarkdown(task));
            copied = true;
            recoveryFeedback = i18n.t('taskEditor.draftCopied');
            if (openSource) {
                await openSource();
                opened = true;
            }
        } catch {
            recoveryFeedback = i18n.t(copied ? 'taskEditor.openConflictSourceFailed' : 'taskEditor.copyDraftFailed');
        } finally {
            isSubmitting = false;
            onSubmittingChange(false);
        }

        if (opened) _onClose();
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

<form class="tasks-modal" use:accessKeyHints inert={isSubmitting} on:submit|preventDefault={_onSubmit}>
    <!-- NEW_TASK_FIELD_EDIT_REQUIRED -->

    <section class="tasks-modal-description-section">
        <div class="tasks-modal-heading-row">
            <label for="description"
                >{@html labelContentWithAccessKey(i18n.t('taskEditor.description'), accesskey('t'))}</label
            >
            {#if configureFields}
                <button
                    type="button"
                    class="tasks-modal-fields-button"
                    on:click={configureFields}
                    aria-label={i18n.t('taskEditor.fields')}
                    title={i18n.t('taskEditor.configureFields')}
                >
                    {i18n.t('taskEditor.fields')}
                </button>
            {/if}
        </div>
        <!-- svelte-ignore a11y-accesskey -->
        <textarea
            aria-required="true"
            aria-invalid={!isDescriptionValid || undefined}
            bind:value={editableTask.description}
            bind:this={descriptionInput}
            id="description"
            class="tasks-modal-description"
            placeholder={i18n.t('taskEditor.descriptionPlaceholder')}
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
                        {#if task.scheduledDateIsInferred && editableTask.scheduledDate === task.scheduled.formatAsDate()}
                            <small class="tasks-modal-inferred-date">{i18n.t('taskEditor.fromFilename')}</small>
                        {/if}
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
                <span>{i18n.t('taskEditor.planGroup')}</span>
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
                            >{@html labelContentWithAccessKey(
                                i18n.t('taskEditor.onlyFutureDates'),
                                accesskey('f'),
                            )}</label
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
            </div>
        </details>
    {/if}

    {#if hasLinks}
        <details id="tasks-modal-links" class="tasks-modal-additional-fields" bind:open={linksOpen}>
            <summary>
                <span>{i18n.t('taskEditor.linksGroup')}</span>
                {#if linkCount}
                    <span class="tasks-modal-additional-fields-count">{linkCount}</span>
                {/if}
                <span class="tasks-modal-additional-fields-chevron" aria-hidden="true">›</span>
            </summary>
            <div class="tasks-modal-additional-fields-content">
                <section class="tasks-modal-dependencies-section">
                    {#if allTasks.length > 0 && mountComplete}
                        {#if isShownInEditModal.before_this}
                            <Dependency
                                id="before_this"
                                type="blockedBy"
                                labelText={i18n.t('taskEditor.dependencies.before')}
                                {task}
                                {editableTask}
                                {allTasks}
                                accesskey={accesskey('b')}
                                placeholder={i18n.t('taskEditor.dependencies.beforeSearch')}
                            />
                        {/if}
                        {#if isShownInEditModal.after_this}
                            <Dependency
                                id="after_this"
                                type="blocking"
                                labelText={i18n.t('taskEditor.dependencies.after')}
                                {task}
                                {editableTask}
                                {allTasks}
                                accesskey={accesskey('e')}
                                placeholder={i18n.t('taskEditor.dependencies.afterSearch')}
                            />
                        {/if}
                    {:else}
                        <div class="tasks-modal-dependencies-unavailable">
                            <i>{i18n.t('taskEditor.dependencies.emptyVault')}</i>
                        </div>
                    {/if}
                </section>
            </div>
        </details>
    {/if}

    {#if hasHistory}
        <details id="tasks-modal-history" class="tasks-modal-additional-fields" bind:open={historyOpen}>
            <summary>
                <span>{i18n.t('taskEditor.historyGroup')}</span>
                {#if historyInvalid}
                    <span class="tasks-modal-additional-fields-error" role="status"
                        >{i18n.t('taskEditor.invalidFields')}</span
                    >
                {:else if isShownInEditModal.created && editableTask.createdDate && !historyOpen}
                    <span class="tasks-modal-history-date"
                        >{i18n.t('taskEditor.createdOn', { date: editableTask.createdDate })}</span
                    >
                {/if}
                <span class="tasks-modal-additional-fields-chevron" aria-hidden="true">›</span>
            </summary>
            <div class="tasks-modal-additional-fields-content">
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
            </div>
        </details>
    {/if}

    {#if sourceConflict || saveError}
        <section class="tasks-modal-source-conflict" tabindex="-1" bind:this={conflictPanel}>
            <p role="alert">{saveError || i18n.t('taskEditor.sourceChanged')}</p>
            {#if manualReview}
                <p role="alert">{i18n.t('taskEditor.rollbackConflict')} {manualReview}</p>
            {/if}
            {#if conflictInfo}
                <strong>{i18n.t('taskEditor.original')}</strong>
                <pre>{conflictInfo.original}</pre>
                <strong>{i18n.t('taskEditor.current')}</strong>
                <pre>{conflictInfo.current ?? i18n.t('taskEditor.lineMissing')}</pre>
            {/if}
            <strong>{i18n.t('taskEditor.draft')}</strong>
            <pre>{editableTask.toDraftMarkdown(task)}</pre>
            <button type="button" disabled={isSubmitting} on:click={() => recoverDraft()}>
                {i18n.t('taskEditor.copyDraft')}
            </button>
            {#if openConflictSource}
                <button type="button" disabled={isSubmitting} on:click={() => recoverDraft(openConflictSource)}>
                    {i18n.t('taskEditor.copyDraftAndOpenSource')}
                </button>
            {/if}
            <p role="status">{recoveryFeedback}</p>
        </section>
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
        {#if !isDescriptionValid}
            <span class="tasks-modal-submit-hint">{i18n.t('taskEditor.nameRequired')}</span>
        {:else if !formIsValid}
            <button class="tasks-modal-fix-error" type="button" on:click={focusFirstError}>
                {i18n.t('taskEditor.fixErrors')}
            </button>
        {/if}
        <button
            disabled={!formIsValid || isSubmitting || !!manualReview}
            type="submit"
            class="mod-cta"
            on:mousedown|preventDefault>{submitLabel}</button
        >
        <button disabled={isSubmitting} type="button" on:click={_onClose} on:mousedown|preventDefault
            >{i18n.t('taskEditor.cancel')}</button
        >
    </section>
</form>

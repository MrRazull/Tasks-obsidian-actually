<script lang="ts">
    import { computePosition, flip, offset, shift, size } from '@floating-ui/dom';
    import { tick } from 'svelte';
    import { i18n } from '../i18n/i18n';
    import type { Task } from '../Task/Task';
    import type { EditableTask } from './EditableTask';
    import {
        DISMISS_DEPENDENCY_SEARCH_EVENT,
        descriptionAdjustedForDependencySearch,
        searchForCandidateTasksForDependency,
    } from './DependencyHelpers';
    import { labelContentWithAccessKey } from './EditTaskHelpers';

    export let task: Task;
    export let editableTask: EditableTask;
    export let allTasks: Task[];
    export let id: string;
    export let type: 'blocking' | 'blockedBy';
    export let labelText: string;
    export let accesskey: string | null;
    export let placeholder: string = 'Type to search...';

    let search: string = '';
    let searchResults: Task[] = [];
    let searchIndex = 0;
    let inputWidth: number;
    let dropdownOpen = false;

    let input: HTMLInputElement;
    let dropdown: HTMLElement;

    function addTask(task: Task) {
        editableTask[type] = [...editableTask[type], task];
        search = '';
        dropdownOpen = false;
    }

    function removeTask(task: Task) {
        editableTask[type] = editableTask[type].filter((item) => item !== task);
    }

    function dismissDropdown(e: Event) {
        if (!dropdownOpen) return;
        e.preventDefault();
        e.stopPropagation();
        dropdownOpen = false;
    }

    function handleDismissRequest(node: HTMLInputElement) {
        node.addEventListener(DISMISS_DEPENDENCY_SEARCH_EVENT, dismissDropdown);
        return {
            destroy: () => node.removeEventListener(DISMISS_DEPENDENCY_SEARCH_EVENT, dismissDropdown),
        };
    }

    function taskKeydown(e: KeyboardEvent) {
        if (e.isComposing) return;

        if (e.key === 'Enter') {
            e.preventDefault();
            const selectedTask = searchResults[searchIndex];
            if (dropdownOpen && selectedTask) addTask(selectedTask);
            return;
        }

        if (e.key === 'Escape') {
            dismissDropdown(e);
            return;
        }

        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            if (!dropdownOpen) {
                dropdownOpen = true;
                return;
            }
            if (searchResults.length === 0) return;
            const direction = e.key === 'ArrowUp' ? -1 : 1;
            searchIndex = (searchIndex + direction + searchResults.length) % searchResults.length;
            void tick().then(() =>
                dropdown?.getElementsByTagName('li')[searchIndex]?.scrollIntoView?.({ block: 'nearest' }),
            );
        }
    }

    function positionDropdown(input: HTMLElement, dropdown: HTMLElement) {
        if (!input || !dropdown) return;

        computePosition(input, dropdown, {
            middleware: [
                offset(6),
                shift(),
                flip(),
                size({
                    apply() {
                        dropdown && Object.assign(dropdown.style, { width: `${inputWidth}px` });
                    },
                }),
            ],
        }).then(({ x, y }) => {
            dropdown.style.left = `${x}px`;
            dropdown.style.top = `${y}px`;
        });
    }

    function displayPath(path: string) {
        return path === task.taskLocation.path ? '' : path;
    }

    function descriptionTooltipText(task: Task) {
        return descriptionAdjustedForDependencySearch(task);
    }

    function showDescriptionTooltip(element: HTMLElement, text: string) {
        const tooltip = element.createDiv();
        tooltip.addClasses(['tooltip', 'pop-up']);
        tooltip.innerText = text;

        computePosition(element, tooltip, {
            placement: 'top',
            middleware: [offset(-18), shift()],
        }).then(({ x, y }) => {
            tooltip.style.left = `${x}px`;
            tooltip.style.top = `${y}px`;
        });

        element.addEventListener('mouseleave', () => tooltip.remove(), { once: true });
    }

    $: {
        positionDropdown(input, dropdown);
    }

    $: {
        searchResults = dropdownOpen
            ? searchForCandidateTasksForDependency(
                  search,
                  allTasks,
                  task,
                  editableTask.blockedBy,
                  editableTask.blocking,
              )
            : [];
        searchIndex = 0;
    }

    $: listboxId = `${id}-options`;
</script>

<label for={id}>{@html labelContentWithAccessKey(labelText, accesskey)}</label>
<!-- svelte-ignore a11y-accesskey -->
<span bind:clientWidth={inputWidth}>
    <input
        bind:this={input}
        bind:value={search}
        use:handleDismissRequest
        on:keydown={taskKeydown}
        on:focus={() => (dropdownOpen = true)}
        on:input={() => (dropdownOpen = true)}
        on:blur={() => (dropdownOpen = false)}
        {accesskey}
        {id}
        class="tasks-modal-dependency-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={dropdownOpen}
        aria-controls={dropdownOpen ? listboxId : undefined}
        aria-activedescendant={dropdownOpen && searchResults[searchIndex] ? `${listboxId}-${searchIndex}` : undefined}
        {placeholder}
    />
</span>
{#if dropdownOpen}
    <div class="task-dependency-dropdown" bind:this={dropdown}>
        <ul class="task-dependency-options" role="listbox" id={listboxId} aria-label={labelText}>
            {#each searchResults as searchTask, index}
                {@const filepath = displayPath(searchTask.taskLocation.path)}
                <!-- svelte-ignore a11y_click_events_have_key_events (keyboard selection is on the combobox) -->
                <li
                    id={`${listboxId}-${index}`}
                    role="option"
                    aria-selected={index === searchIndex}
                    on:mousedown|preventDefault
                    on:click={() => addTask(searchTask)}
                    class:selected={index === searchIndex}
                    on:mouseenter={() => (searchIndex = index)}
                >
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <div
                        class={filepath ? 'dependency-name-shared' : 'dependency-name'}
                        on:mouseenter={(e) =>
                            showDescriptionTooltip(e.currentTarget, descriptionTooltipText(searchTask))}
                    >
                        [{searchTask.status.symbol}] {descriptionAdjustedForDependencySearch(searchTask)}
                    </div>
                    {#if filepath}
                        <!-- svelte-ignore a11y_no_static_element_interactions -->
                        <div
                            class="dependency-path"
                            on:mouseenter={(e) => showDescriptionTooltip(e.currentTarget, filepath)}
                        >
                            {filepath}
                        </div>
                    {/if}
                </li>
            {/each}
        </ul>
        {#if searchResults.length === 0}
            <div role="status">{i18n.t('editModal.dependencies.noMatchingTasks')}</div>
        {/if}
    </div>
{/if}
{#if editableTask[type].length !== 0}
    <div class="task-dependencies-container results-dependency">
        {#each editableTask[type] as task}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                class="task-dependency"
                on:mouseenter={(e) => showDescriptionTooltip(e.currentTarget, descriptionTooltipText(task))}
            >
                <span class="task-dependency-name"
                    >[{task.status.symbol}] {descriptionAdjustedForDependencySearch(task)}</span
                >

                <!-- 'mousedown|preventDefault' keeps focus where it is while this button is
                     tapped, so that the focus-dependent padding in TaskModal.scss does not
                     move the modal contents mid-tap. See the longer note in EditTask.svelte. -->
                <button
                    on:click={() => removeTask(task)}
                    on:mousedown|preventDefault
                    type="button"
                    class="task-dependency-delete"
                    aria-label={i18n.t('taskEditor.dependencyDelete', {
                        task: descriptionAdjustedForDependencySearch(task) + ' (' + task.path + ')',
                    })}
                >
                    {i18n.t('taskEditor.removeLink')}
                </button>
            </div>
        {/each}
    </div>
{/if}

<style>
    .task-dependency-options {
        margin: 0;
        padding: 0;
    }
</style>

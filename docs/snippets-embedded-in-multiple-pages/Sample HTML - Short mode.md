<!-- snippet: QueryResultsRenderer.test.QueryResultsRenderer_-_rendering_queries_fully_populated_task_-_short_mode.approved.html -->
```html
<!--
  - [ ] Do exercises #todo #health 🆔 abcdef ⛔ 123456,abc123 🔼 🔁 every day when done 🏁 delete ➕ 2023-07-01 🛫 2023-07-02 ⏳ 2023-07-03 📅 2023-07-04 ❌ 2023-07-06 ✅ 2023-07-05 ^dcf64c
-->

<div>
  <div class="plugin-tasks-toolbar">
    <label test-icon="lucide-filter">
      <input
        type="text"
        placeholder="Filter by description…"
        aria-label="Filter results"
        test-tooltip="Filter results" />
    </label>
    <button
      class="plugin-tasks-toolbar-clear-filter"
      type="button"
      test-icon="lucide-x"
      aria-label="Clear filter"
      test-tooltip="Clear filter"
      hidden=""></button>
    <span class="plugin-tasks-toolbar-filter-status" aria-live="polite" role="status"></span>
    <button
      class="plugin-tasks-toolbar-copy-results"
      type="button"
      test-icon="lucide-copy"
      test-tooltip="Copy results"
      aria-label="Copy results">
      <span class="tasks-copy-caption">Copy</span>
    </button>
  </div>
  <ul class="contains-task-list plugin-tasks-query-result tasks-layout-short-mode">
    <li
      class="task-list-item plugin-tasks-list-item"
      data-task-priority="medium"
      data-task-created="past-4d"
      data-task-start="past-3d"
      data-task-scheduled="past-2d"
      data-task-due="past-1d"
      data-task-cancelled="future-1d"
      data-task-done="today"
      data-task=""
      data-line="0"
      data-task-status-name="Todo"
      data-task-status-type="TODO">
      <input class="task-list-item-checkbox" type="checkbox" title="Right-click for options" data-line="0" />
      <span class="tasks-list-text">
        <span class="task-description"><span>Do exercises #todo #health</span></span>
        <span class="task-id"><span>🆔</span></span>
        <span class="task-dependsOn"><span>⛔</span></span>
        <span class="task-priority" data-task-priority="medium"><span>🔼</span></span>
        <span class="task-recurring"><span>🔁</span></span>
        <span class="task-onCompletion"><span>🏁</span></span>
        <span
          class="task-created"
          data-task-created="past-4d"
          title="Click to edit created date, Right-click for more options">
          <span>➕</span>
        </span>
        <span
          class="task-start"
          data-task-start="past-3d"
          title="Click to edit start date, Right-click for more options">
          <span>🛫</span>
        </span>
        <span
          class="task-scheduled"
          data-task-scheduled="past-2d"
          title="Click to edit scheduled date, Right-click for more options">
          <span>⏳</span>
        </span>
        <span class="task-due" data-task-due="past-1d" title="Click to edit due date, Right-click for more options">
          <span>📅</span>
        </span>
        <span
          class="task-cancelled"
          data-task-cancelled="future-1d"
          title="Click to edit cancelled date, Right-click for more options">
          <span>❌</span>
        </span>
        <span class="task-done" data-task-done="today" title="Click to edit done date, Right-click for more options">
          <span>✅</span>
        </span>
        <span class="task-block-link"><span>^dcf64c</span></span>
      </span>
      <span class="task-extras">
        <span class="tasks-urgency">18.157</span>
        <span class="tasks-backlink">
          <a
            rel="noopener"
            target="_blank"
            href="some/folder/fileName.md"
            class="internal-link internal-link-short-mode"
            aria-label="Open source note some/folder/fileName.md > My Header"
            title="some/folder/fileName.md > My Header"
            data-tooltip="some/folder/fileName.md > My Header"
            test-icon="file-text">
            <span>Source</span>
          </a>
        </span>
        <a class="tasks-edit" href="#" title="Edit task" role="button" aria-label="Edit task" test-icon="pencil">
          <span>Edit</span>
        </a>
        <a
          class="tasks-add-update"
          href="#"
          title="Add update"
          role="button"
          aria-label="Add update"
          test-icon="message-square-plus">
          <span>Add update</span>
        </a>
        <a
          class="tasks-postpone tasks-postpone-short-mode"
          href="#"
          title="Due · 2023-07-04 → 2023-07-06 · Right-click for other intervals"
          role="button"
          aria-label="Postpone Due by one day"
          test-icon="calendar-plus">
          <span>Due +1 day</span>
        </a>
        <a
          class="tasks-more-actions"
          href="#"
          title="More actions"
          role="button"
          aria-label="More actions"
          aria-haspopup="menu"
          test-icon="ellipsis">
          <span>More actions</span>
        </a>
      </span>
    </li>
  </ul>
  <div class="task-count">Tasks · 1</div>
</div>
```
<!-- endSnippet -->

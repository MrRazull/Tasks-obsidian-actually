---
publish: true
---

# Quick Search

> [!released]
> Introduced in Tasks 8.4.0.

## Introduction

Use the `Tasks: Quick search` command to find incomplete tasks in your working set. The [[Global Filter]] defines the indexed tasks. The [[Global Query]] filters the working set by default.

You can assign a hotkey to `Tasks: Quick search` in Obsidian's [Hotkeys settings](https://help.obsidian.md/Customization/Hotkeys).

![The Command Palette showing Tasks: Quick search](../images/quick-search-command-palette.png)
<span class="caption">The Command Palette showing Tasks: Quick search</span>

## Searching

Start typing in the search dialog to filter tasks by their description. By default, Quick Search uses case-insensitive fuzzy matching. The characters in your search must appear in the same order, but they do not need to be next to each other.

Find the options under **Settings → Tasks → Quick search**, or use the settings icon inside Quick Search. Turn off `Fuzzy matching` to use case-insensitive substring matching, where the text you type must appear as one continuous sequence.

Turn on `Include completed tasks` to include tasks that match the Tasks `done` filter. Under **Where to search**, choose **Working set** to apply filters from the Global Query, or **Whole index** to search all indexed tasks. The Global Filter and completion preference apply to both scopes. The options are saved across reloads.

Quick Search does not search task tags, file names, or headings.

## Results

Each result shows status, the task description, the source line, and dates or recurrence. Matches outside the working set carry a label. Press Enter to open the source line. Use the edit or update button to preview a change before saving. Press Esc to close the dialog.

![Quick search results](../images/quick-search-results.png)
<span class="caption">Quick search results</span>

## How Quick Search Works

> [!released]
> Fuzzy matching was introduced in Tasks 8.5.0.

- The task description is searched.
  - With `Fuzzy matching` enabled, closer matches are shown first.
  - With `Fuzzy matching` disabled, the search looks for the exact, continuous text you type.
  - Both matching modes are case-insensitive.
  - It does not search the task tags, file names, or headings.
  - Be aware of spaces at the start and end of the search string, as they may cause valid matches not to be found.
- Results with equal match quality, or all results when `Fuzzy matching` is disabled, are sorted by description, ignoring Markdown formatting.
  - If tasks have the same description, they are then sorted using the [[Sorting#Default sort order|Tasks default sort order]].
- If you use a [[Global Filter]], Quick Search respects the [[Global Filter#Settings for the Global Filter|Remove global filter from description]] setting.
- Quick Search applies the [[Global Query]] in the working set. If the Global Query is invalid, the dialog reports it and shows matches from the Global Filter.

## Support

Before creating a new bug report or feature request about Quick Search, please check existing items to avoid duplicates.

You do not need to search manually: the links below are already filtered to the label `"scope: quick search"`.

- Check both Open and Closed items.
- If you find an existing item, support it there instead of adding a `+1` comment. See [[About Support and Help#How to support an existing request|How to support an existing request]].

| Type | Open | Closed | Notes |
| --- | --- | --- | --- |
| Issues | [Open](https://github.com/obsidian-tasks-group/obsidian-tasks/issues?q=is%3Aopen%20label%3A%22scope%3A+quick+search%22%20is%3Aissue%20) | [Closed](https://github.com/obsidian-tasks-group/obsidian-tasks/issues?q=is%3Aclosed%20label%3A%22scope%3A+quick+search%22%20is%3Aissue%20) | bug reports and feature requests |
| Discussions | [Open](https://github.com/obsidian-tasks-group/obsidian-tasks/discussions/categories/ideas-any-new-feature-requests-go-in-issues-please?discussions_q=is%3Aopen+label%3A%22scope%3A+quick+search%22+category%3A%22Ideas%3A+Any+New+Feature+Requests+go+in+Issues+please%22+sort%3Atop) | [Closed](https://github.com/obsidian-tasks-group/obsidian-tasks/discussions/categories/ideas-any-new-feature-requests-go-in-issues-please?discussions_q=is%3Aclosed+label%3A%22scope%3A+quick+search%22+category%3A%22Ideas%3A+Any+New+Feature+Requests+go+in+Issues+please%22+sort%3Atop) | older feature discussions from before late 2022 |

If you do not find an existing item in Issues or Discussions, see [[About Support and Help]] for how to report a bug or request a feature.

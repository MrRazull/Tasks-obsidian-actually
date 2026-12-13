import { readFileSync } from 'fs';
import { verify } from '@approval-tests/approvals/lib/Providers/Vitest/VitestApprovals';
import { findLineNumberOfTaskToToggle } from '../../src/Obsidian/File';
import type { MockTogglingDataForTesting } from '../../src/lib/MockDataCreator';

/**
 * A function to help test File.findLineNumberOfTaskToToggle()
 *
 * It uses mock data to simulate user behaviour.
 *
 * This is a fragile method of testing, but right now is better than no automated
 * testing at all.
 *
 * Input files for {@link jsonFileName} are in `tests/__test_data__/MockDataForTogglingTasks`
 * They are created by:
 *   1. setting logDataForMocking to true in File.ts.
 *   2. Running a local build on the plugin
 *   3. Showing the console
 *   4. Setting up a small markdown file with the scenario to test
 *   5. Working the steps required to make the toggle operation fail
 *   6. Grabbing the console output
 *   7. Pasting it in to a new JSON file in `tests/__test_data__/MockDataForTogglingTasks`
 *   8. Auto-formatting the JSON so that it is readable.
 * @param jsonFileName
 * @param taskLineToToggle
 * @param expectedLineNumber
 * @param actualIncorrectLineFound - optional, only needed if the wrong line would be toggled.
 */
function testFindLineNumberOfTaskToToggle(
    jsonFileName: string,
    taskLineToToggle: string,
    expectedLineNumber: number | undefined,
    actualIncorrectLineFound?: string,
) {
    // Arrange
    const data = readFileSync('tests/__test_data__/MockDataForTogglingTasks/' + jsonFileName, 'utf-8');
    const everything: MockTogglingDataForTesting = JSON.parse(data);
    expect(everything.taskData.originalMarkdown).toEqual(taskLineToToggle);

    // Act
    const originalTask = everything.taskData;
    const fileLines = everything.fileData.fileLines;
    const listItemsCache = everything.cacheData.listItemsCache;

    let errorString: string | undefined;
    const captureError = (message: string) => {
        errorString = message;
    };

    const result = findLineNumberOfTaskToToggle(
        originalTask,
        fileLines,
        listItemsCache,
        captureError.bind(errorString),
    );

    // Assert
    let descriptionOfOutcome = '';
    if (errorString !== undefined) {
        descriptionOfOutcome = errorString;
    } else if (result === undefined) {
        descriptionOfOutcome = 'Could not find line for task';
    } else {
        descriptionOfOutcome = 'Success. Line found OK. No error reported.';
    }
    verify(descriptionOfOutcome);

    if (expectedLineNumber !== undefined) {
        expect(result).not.toBeUndefined();
        expect(result).toEqual(expectedLineNumber);

        const expectedLine = actualIncorrectLineFound ? actualIncorrectLineFound : everything.taskData.originalMarkdown;
        expect(everything.fileData.fileLines[result!]).toEqual(expectedLine);
    } else {
        expect(result).toBeUndefined();
    }
}

describe('replaceTaskWithTasks', () => {
    it('valid 2-task test', () => {
        const jsonFileName = 'single_task_valid_data.json';
        const taskLineToToggle = '- [ ] #task task 2';
        const expectedLineNumber = 5;
        testFindLineNumberOfTaskToToggle(jsonFileName, taskLineToToggle, expectedLineNumber);
    });

    // --------------------------------------------------------------------------------
    // Issue 688
    it('issue 688 - block referenced task', () => {
        const jsonFileName = '688_toggle_block_referenced_line_overwrites_wrong_line.json';
        const taskLineToToggle = '- [ ] #task task2b ^ca47c7';

        const expectedLineNumber = 8;
        testFindLineNumberOfTaskToToggle(jsonFileName, taskLineToToggle, expectedLineNumber);
    });

    // --------------------------------------------------------------------------------
    // Issue 1680
    it('issue 1680 - Cannot read properties of undefined', () => {
        const jsonFileName = '1680_task_line_number_past_end_of_file.json';
        const taskLineToToggle = '- [ ] #task Section 2/Task 2';

        const expectedLineNumber = 9;
        testFindLineNumberOfTaskToToggle(jsonFileName, taskLineToToggle, expectedLineNumber);
    });

    // --------------------------------------------------------------------------------
});

describe('locating a task from a stale query', () => {
    const originalMarkdown = '- [ ] #task Original';
    const original = {
        originalMarkdown,
        taskLocation: { lineNumber: 1, sectionStart: 0, sectionIndex: 0, path: 'Source.md', precedingHeader: null },
    };
    const indexedTask = (line: number) => {
        const location = { line, col: 0, offset: 0 };
        return { task: ' ', position: { start: location, end: location } };
    };

    it('leaves a fenced example alone after the real task text changed', () => {
        const lines = ['# Title', '- [ ] #task Changed', '```md', originalMarkdown, '```'];
        expect(findLineNumberOfTaskToToggle(original, lines, [indexedTask(1)], vi.fn())).toBeUndefined();
    });

    it('finds a uniquely indexed moved task even alongside an identical fenced example', () => {
        const lines = ['```md', originalMarkdown, '```', originalMarkdown];
        expect(findLineNumberOfTaskToToggle(original, lines, [indexedTask(3)], vi.fn())).toBe(3);
    });

    it('rejects a moved task with two indistinguishable indexed matches', () => {
        const lines = ['# Title', 'Inserted', originalMarkdown, originalMarkdown];
        expect(
            findLineNumberOfTaskToToggle(original, lines, [indexedTask(2), indexedTask(3)], vi.fn()),
        ).toBeUndefined();
    });

    it.each(['~~~js', '> \x60\x60\x60md', '%%', '<!--', '---'])('vetoes stale metadata in %s', (opening) => {
        expect(
            findLineNumberOfTaskToToggle(original, [opening, originalMarkdown], [indexedTask(1)], vi.fn()),
        ).toBeUndefined();
    });

    it('rejects a duplicate on the original line even if metadata only contains one copy', () => {
        expect(
            findLineNumberOfTaskToToggle(
                original,
                ['# Heading', originalMarkdown, originalMarkdown],
                [indexedTask(1)],
                vi.fn(),
            ),
        ).toBeUndefined();
    });

    it('accepts a nested Markdown task next to a comment example', () => {
        const nested = '    ' + originalMarkdown;
        expect(
            findLineNumberOfTaskToToggle(
                { ...original, originalMarkdown: nested },
                ['<!--', nested, '-->', '- [ ] Parent', nested],
                [indexedTask(4)],
                vi.fn(),
            ),
        ).toBe(4);
    });
});

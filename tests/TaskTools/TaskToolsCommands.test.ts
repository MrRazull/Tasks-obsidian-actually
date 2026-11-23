import { findTasksQueryBlock } from '../../src/TaskTools';

describe('task tools command helpers', () => {
    it('extracts the Tasks query block under the cursor', () => {
        const markdown = [
            '# Tasks',
            '',
            '```tasks',
            'not done',
            'sort by due',
            '```',
            '',
            '```query',
            'ignored',
            '```',
        ].join('\n');

        expect(findTasksQueryBlock(markdown, 4)).toBe('not done\nsort by due');
        expect(findTasksQueryBlock(markdown, 2)).toBeUndefined();
        expect(findTasksQueryBlock(markdown, 8)).toBeUndefined();
    });
});

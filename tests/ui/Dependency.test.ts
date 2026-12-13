import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import Dependency from '../../src/ui/Dependency.svelte';
import { EditableTask } from '../../src/ui/EditableTask';
import { TaskBuilder } from '../TestingTools/TaskBuilder';

async function renderDependency() {
    const task = new TaskBuilder().description('Current task').build();
    const first = new TaskBuilder().description('First candidate').build();
    const second = new TaskBuilder().description('Second candidate').build();
    const allTasks = [task, first, second];
    const editableTask = EditableTask.fromTask(task, allTasks);
    const result = render(Dependency, {
        task,
        editableTask,
        allTasks,
        id: 'before_this',
        type: 'blockedBy',
        labelText: 'Before this',
        accesskey: null,
    });
    const input = result.getByRole('combobox', { name: 'Before this' }) as HTMLInputElement;
    expect(input.labels?.[0]?.htmlFor).toBe(input.id);
    input.focus();
    await tick();
    return { result, input, editableTask, first, second };
}

describe('Dependency search', () => {
    afterEach(cleanup);

    it('moves from the first result and adds the selected task exactly once', async () => {
        const { result, input, editableTask, second } = await renderDependency();
        const [firstOption, secondOption] = result.getAllByRole('option');
        expect(input.getAttribute('aria-controls')).toBe(result.getByRole('listbox').id);
        expect(input.getAttribute('aria-activedescendant')).toBe(firstOption.id);

        await fireEvent.keyDown(input, { key: 'ArrowUp' });
        expect(input.getAttribute('aria-activedescendant')).toBe(secondOption.id);
        await fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(input.getAttribute('aria-activedescendant')).toBe(firstOption.id);
        await fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(secondOption.getAttribute('aria-selected')).toBe('true');

        await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        expect(editableTask.blockedBy).toEqual([]);
        await fireEvent.keyDown(input, { key: 'Enter' });
        await fireEvent.keyDown(input, { key: 'Enter' });
        expect(editableTask.blockedBy).toEqual([second]);
        const remove = result.getByRole('button', { name: /Remove link to Second candidate/ });
        expect(remove).toBeTruthy();
        expect(result.queryByRole('listbox')).toBeNull();
    });

    it('keeps focus and leaves dependencies alone when Enter finds nothing or Escape dismisses the popup', async () => {
        const { result, input, editableTask } = await renderDependency();
        await fireEvent.input(input, { target: { value: 'no matching candidate' } });

        expect(result.getByRole('status').textContent).toBe('No matching tasks');
        expect(input.hasAttribute('aria-activedescendant')).toBe(false);
        await fireEvent.keyDown(input, { key: 'Enter' });
        expect(editableTask.blockedBy).toEqual([]);
        expect(input.getAttribute('aria-expanded')).toBe('true');

        await expect(fireEvent.keyDown(input, { key: 'Escape' })).resolves.toBe(false);
        expect(input.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe('no matching candidate');
    });

    it('supports a pointer click on an option while keeping focus in the search', async () => {
        const { result, input, editableTask, first } = await renderDependency();
        const option = result.getByRole('option', { name: /First candidate/ });
        await expect(fireEvent.mouseDown(option)).resolves.toBe(false);
        await fireEvent.click(option);
        expect(editableTask.blockedBy).toEqual([first]);
        expect(document.activeElement).toBe(input);
    });
    it('wraps in both directions and leaves IME confirmation to the input', async () => {
        const { result, input, editableTask } = await renderDependency();
        const options = result.getAllByRole('option');
        await fireEvent.keyDown(input, { key: 'ArrowUp' });
        expect(input.getAttribute('aria-activedescendant')).toBe(options[1].id);
        await fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(input.getAttribute('aria-activedescendant')).toBe(options[0].id);
        await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
        expect(editableTask.blockedBy).toEqual([]);
    });
});

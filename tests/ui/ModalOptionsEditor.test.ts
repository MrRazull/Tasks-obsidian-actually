import { fireEvent, waitFor } from '@testing-library/svelte';
import type { EditModalShowSettings } from '../../src/Config/EditModalShowSettings';
import { type Settings, getSettings, resetSettings, updateSettings } from '../../src/Config/Settings';
import {
    checkAndClickApplyButton,
    checkAndClickCancelButton,
    renderAndCheckModal,
    verifyModalHTML,
} from './ModalOptionsEditorTestHelpers';
import { optionsWithoutARandomField, uncheckCheckbox } from './RenderingTestHelpers';

afterEach(() => {
    resetSettings();
});

describe('ModalOptionsEditor snapshot tests', () => {
    it('should match snapshot', async () => {
        await verifyModalHTML();
    });

    it('should match snapshot - all options present even when a random option is absent', async () => {
        updateSettings({ isShownInEditModal: optionsWithoutARandomField() });

        await verifyModalHTML();
    });
});

describe('ModalOptionsEditor settings edit tests', () => {
    it('labels every field, keeping ids separate from the editor underneath', () => {
        const { result, container } = renderAndCheckModal();
        const labels = Array.from(container.querySelectorAll('label')).map((n) => n.textContent?.trim());
        expect(labels).toHaveLength(11);
        expect(result.getByLabelText('Due').id).toBe('tasks-visible-due');
        expect(result.getByLabelText('What must be done first').id).toBe('tasks-visible-before_this');
        expect(result.getByLabelText('Tasks waiting for this one').id).toBe('tasks-visible-after_this');
        expect(container.querySelectorAll('fieldset > legend')).toHaveLength(4);
    });

    it('preserves preferences changed elsewhere and keeps the selected fields after a write failure', async () => {
        const save = vi.fn().mockRejectedValueOnce(new Error('Write failed')).mockResolvedValueOnce(undefined);
        const { result, container } = renderAndCheckModal(save);
        const due = result.getByLabelText('Due') as HTMLInputElement;
        const includeCompleted = !getSettings().quickSearch.includeCompleted;
        updateSettings({ quickSearch: { includeCompleted } });
        await fireEvent.click(due);
        checkAndClickApplyButton(result);
        await waitFor(() => expect(container.querySelector('[role=alert]')?.textContent).toContain('Could not save'));
        expect(getSettings().isShownInEditModal.due).toBe(true);
        expect(getSettings().quickSearch.includeCompleted).toBe(includeCompleted);
        expect(due.checked).toBe(false);
        checkAndClickApplyButton(result);
        await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
        expect(getSettings().isShownInEditModal.due).toBe(false);
    });

    let savedSettings: Settings;
    beforeEach(() => {
        savedSettings = getSettings();
    });

    const saveSettings = () => (savedSettings = getSettings());

    const fields = Object.keys(getSettings().isShownInEditModal) as (keyof EditModalShowSettings)[];

    it.each(fields)('should set %s as hidden when Apply is clicked', async (field) => {
        const { result, container } = renderAndCheckModal(saveSettings);

        await uncheckCheckbox(container, 'tasks-visible-' + field);
        // unchecking has not changed the global settings
        expect(getSettings().isShownInEditModal[field]).toEqual(true);

        checkAndClickApplyButton(result);
        // clicking the apply button actually saves the settings globally
        expect(getSettings().isShownInEditModal[field]).toEqual(false);
        // checking that the settings edit would be saved in data.json
        expect(savedSettings.isShownInEditModal[field]).toEqual(false);
    });

    it.each(fields)('should not save changes when Cancel is clicked', async (field) => {
        const { result, container } = renderAndCheckModal(saveSettings);

        await uncheckCheckbox(container, 'tasks-visible-' + field);

        checkAndClickCancelButton(result);
        // clicking the cancel button has not saved the settings globally
        expect(getSettings().isShownInEditModal[field]).toEqual(true);
        // checking that the settings edit would not be saved in data.json
        expect(savedSettings.isShownInEditModal[field]).toEqual(true);
    });
});

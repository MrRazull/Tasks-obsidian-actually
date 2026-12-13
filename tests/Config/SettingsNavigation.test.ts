import type { Setting, SettingGroup } from 'obsidian';
import { settingsNavigation } from '../../src/Config/SettingsNavigation';

function navigation() {
    const container = document.body.createDiv();
    const settingEl = container.createDiv('setting-item');
    const controlEl = settingEl.createDiv('setting-item-control');
    const createRow = (group: HTMLElement, name: string) => {
        const row = group.createDiv('setting-item');
        row.createDiv({ cls: 'setting-item-name', text: name });
        return row;
    };
    createRow(container.createDiv('capture'), 'Time');
    const dates = container.createDiv('dates');
    dates.createDiv({ cls: ['setting-item', 'setting-item-heading'], text: 'Postpone' });
    createRow(dates, 'Перенести').createDiv({ cls: 'setting-item-description', text: 'Счётчик дней' });
    createRow(dates, 'Page');
    createRow(dates, 'Dependent').style.display = 'none';
    const group = settingsNavigation(container, [
        { id: 'entry', label: 'Entry', groups: [{ type: 'group', cls: 'capture', items: [{ name: 'Time' }] }] },
        {
            id: 'dates',
            label: 'Dates',
            groups: [
                {
                    type: 'group',
                    cls: 'dates',
                    heading: 'Postpone',
                    items: [
                        { name: 'Перенести', aliases: ['tomorrow'] },
                        { name: 'Page', type: 'page', items: [{ type: 'list', items: [{ name: 'custom preset' }] }] },
                        { name: 'Dependent', visible: () => false },
                    ],
                },
            ],
        },
    ]);
    const row = group.items![0];
    if (!('render' in row) || !row.render) throw new Error('Missing navigation');
    const navigationRow: Pick<Setting, 'settingEl' | 'controlEl'> = { settingEl, controlEl };
    row.render(navigationRow as Setting, {} as SettingGroup);
    const input = container.querySelector('input')!;
    const search = (query: string) => {
        input.value = query;
        input.dispatchEvent(new Event('input'));
    };
    const button = (section: string) =>
        container.querySelector<HTMLButtonElement>(`[data-tasks-section="${section}"]`)!;
    const visible = (selector: string) => !container.querySelector(selector)!.closest('[data-tasks-filtered]');
    const status = () => container.querySelector('[role=status]')!.textContent;
    return { container, input, search, button, visible, status };
}

describe('Tasks settings navigation', () => {
    afterEach(() => document.body.replaceChildren());

    it('opens all sections for native search, filters locally and restores the section on Escape', () => {
        const { button, visible, input, search } = navigation();
        expect(button('all').getAttribute('aria-pressed')).toBe('true');
        expect(visible('.dates')).toBe(true);
        button('entry').click();
        expect(visible('.dates')).toBe(false);
        search('  СЧЕТЧИК  dates  ');
        expect(visible('.dates')).toBe(true);
        expect(visible('.capture')).toBe(false);
        expect(visible('.dates .setting-item-heading')).toBe(true);
        expect(visible('.dates .setting-item:nth-child(3)')).toBe(false);
        expect(button('all').getAttribute('aria-pressed')).toBe('true');
        const escape = () =>
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(escape()).toBe(false);
        expect(input.value).toBe('');
        expect(visible('.capture')).toBe(true);
        expect(visible('.dates')).toBe(false);
        expect(button('entry').getAttribute('aria-pressed')).toBe('true');
        expect(escape()).toBe(true);
    });

    it('finds aliases and pages, announces empty results and restores focus without exposing disabled rows', () => {
        const { container, input, search, visible, status } = navigation();
        search('tomorrow');
        expect(visible('.dates .setting-item:nth-child(2)')).toBe(true);
        search('page');
        expect(visible('.dates .setting-item:nth-child(3)')).toBe(true);
        expect(visible('.dates .setting-item:nth-child(2)')).toBe(false);
        search('custom preset');
        expect(visible('.dates .setting-item:nth-child(3)')).toBe(true);
        search('dependent');
        expect(status()).toContain('No settings found');
        search('not found');
        expect(visible('.dates')).toBe(false);
        expect(visible('.capture')).toBe(false);
        container.querySelector<HTMLButtonElement>('.tasks-settings-clear')!.click();
        expect(document.activeElement).toBe(input);
        expect(status()).toBe('');
        expect(container.querySelector<HTMLElement>('.dates .setting-item:last-child')!.style.display).toBe('none');
        expect(visible('.dates')).toBe(true);
        expect(visible('.capture')).toBe(true);
    });
});

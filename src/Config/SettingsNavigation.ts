import type { Setting, SettingDefinitionGroup, SettingDefinitionItem } from 'obsidian';
import { i18n } from '../i18n/i18n';

interface SettingsSection {
    id: string;
    label: string;
    groups: SettingDefinitionGroup[];
}

function normalize(text: string): string {
    return text.toLowerCase().replace(/ё/g, 'е').trim();
}

function nestedNames(items: SettingDefinitionItem[] = []): string[] {
    return items
        .flatMap((item) => [
            'name' in item ? item.name : item.heading,
            ...('items' in item ? nestedNames(item.items) : []),
        ])
        .filter((name): name is string => !!name);
}

function filterGroup(
    el: HTMLElement,
    section: SettingsSection,
    group: SettingDefinitionGroup,
    terms: string[],
): boolean {
    const rows = el.querySelectorAll<HTMLElement>('.setting-item:not(.setting-item-heading)');
    let matched = false;
    rows.forEach((row) => {
        if (!terms.length) {
            row.removeAttribute('data-tasks-filtered');
            return;
        }
        const name = row.querySelector('.setting-item-name')?.textContent?.trim() ?? '';
        const description = row.querySelector('.setting-item-description')?.textContent ?? '';
        const def = group.items?.find((item) => item.name === name);
        const aliases = def && 'type' in def ? nestedNames(def.items) : def?.aliases;
        const text = normalize([section.label, group.heading, name, description, ...(aliases ?? [])].join(' '));
        const matches = terms.every((term) => text.includes(term));
        row.toggleAttribute('data-tasks-filtered', !matches);
        if (matches && !row.hidden && row.style.display !== 'none' && !row.classList.contains('is-hidden'))
            matched = true;
    });
    return matched;
}

/**
 * Keep every definition available to Obsidian's global search, including pages.
 * Local filtering is transient. Never override the host's own visibility flags
 * or rebuild controls while the user is typing.
 */
export function settingsNavigation(container: HTMLElement, sections: SettingsSection[]): SettingDefinitionGroup {
    const label = i18n.t('settings.navigation.search');
    return {
        type: 'group',
        cls: 'tasks-settings-header',
        items: [
            {
                name: label,
                searchable: false,
                render: (setting) => renderNavigation(setting, container, sections, label),
            },
        ],
    };
}

function renderNavigation(setting: Setting, container: HTMLElement, sections: SettingsSection[], label: string): void {
    setting.settingEl.classList.add('tasks-settings-navigation');
    const field = setting.controlEl.createDiv('tasks-settings-field');
    const input = field.createEl('input', { type: 'search' });
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    const clear = field.createEl('button', { cls: 'tasks-settings-clear' });
    clear.type = 'button';
    clear.textContent = i18n.t('settings.navigation.clear');
    clear.hidden = true;

    const bar = setting.controlEl.createDiv('tasks-settings-sections');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', i18n.t('settings.navigation.sections'));
    const feedback = setting.controlEl.createDiv('tasks-settings-feedback');
    feedback.setAttribute('role', 'status');

    let selected = 'all';
    const choices = [{ id: 'all', label: i18n.t('settings.navigation.all') }, ...sections];
    const buttons = choices.map(({ id, label }) => {
        const button = bar.createEl('button');
        button.type = 'button';
        button.dataset.tasksSection = id;
        button.textContent = label;
        button.setAttribute('aria-pressed', String(id === selected));
        button.addEventListener('click', () => {
            selected = id;
            input.value = '';
            filter();
        });
        return button;
    });

    function filter(): void {
        const query = normalize(input.value);
        const terms = query ? query.split(/\s+/) : [];
        const active = query ? 'all' : selected;
        clear.hidden = input.value.length === 0;
        for (const button of buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.tasksSection === active));
        }

        let found = false;
        for (const section of sections) {
            for (const group of section.groups) {
                const el = container.querySelector<HTMLElement>('.' + group.cls);
                if (!el) continue;
                const matched = filterGroup(el, section, group, terms);
                const show = (active === 'all' || section.id === active) && (!query || matched);
                el.toggleAttribute('data-tasks-filtered', !show);
                found ||= show;
            }
        }
        feedback.textContent = !query
            ? ''
            : found
              ? i18n.t('settings.navigation.results')
              : i18n.t('settings.navigation.empty');
    }

    function reset(): void {
        input.value = '';
        filter();
        input.focus();
    }
    clear.addEventListener('click', reset);
    input.addEventListener('input', filter);
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !event.isComposing && input.value) {
            event.preventDefault();
            event.stopPropagation();
            reset();
        }
    });
}

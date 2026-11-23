import { type App, Modal, Setting } from 'obsidian';
import type { QuickSearchSettings } from '../Config/Settings';
import { i18n } from '../i18n/i18n';

export interface QuickSearchOptionsModalParams {
    app: App;
    settings: QuickSearchSettings;
    onChange: (changes: Partial<QuickSearchSettings>) => Promise<void>;
}

interface QuickSearchOption {
    name: string;
    desc: string;
    render: (setting: Setting) => void;
}

/** The settings tab and the search modal edit the same saved preferences. */
export function quickSearchOptions(
    getOptions: () => QuickSearchSettings,
    onChange: QuickSearchOptionsModalParams['onChange'],
): QuickSearchOption[] {
    return [
        {
            name: i18n.t('quickSearch.scope'),
            desc: i18n.t('quickSearch.scopeDescription'),
            render: (setting) => {
                setting.settingEl.dataset.tasksQuickSearchOption = 'scope';
                setting.addDropdown((dropdown) =>
                    dropdown
                        .addOption('working', i18n.t('quickSearch.workingScope'))
                        .addOption('all', i18n.t('quickSearch.searchWholeIndex'))
                        .setValue(getOptions().wholeIndex ? 'all' : 'working')
                        .onChange((scope) => onChange({ wholeIndex: scope === 'all' })),
                );
            },
        },
        {
            name: i18n.t('quickSearch.includeCompleted'),
            desc: i18n.t('quickSearch.includeCompletedDescription'),
            render: (setting) => {
                setting.settingEl.dataset.tasksQuickSearchOption = 'include-completed';
                setting.addToggle((toggle) =>
                    toggle
                        .setValue(getOptions().includeCompleted)
                        .onChange((includeCompleted) => onChange({ includeCompleted })),
                );
            },
        },
        {
            name: i18n.t('quickSearch.fuzzyMatching'),
            desc: i18n.t('quickSearch.fuzzyMatchingDescription'),
            render: (setting) => {
                setting.settingEl.dataset.tasksQuickSearchOption = 'fuzzy-matching';
                setting.addToggle((toggle) =>
                    toggle
                        .setValue(getOptions().fuzzyMatching)
                        .onChange((fuzzyMatching) => onChange({ fuzzyMatching })),
                );
            },
        },
    ];
}

/** Allows users to change Quick Search behaviour without leaving the search modal. */
export class QuickSearchOptionsModal extends Modal {
    constructor(private readonly params: QuickSearchOptionsModalParams) {
        super(params.app);
    }

    public onOpen(): void {
        const { settings, onChange } = this.params;
        this.titleEl.setText(i18n.t('quickSearch.optionsTitle'));

        for (const option of quickSearchOptions(() => settings, onChange)) {
            option.render(new Setting(this.contentEl).setName(option.name).setDesc(option.desc));
        }
    }

    public onClose(): void {
        this.contentEl.empty();
    }
}

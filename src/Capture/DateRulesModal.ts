import { type App, Modal, Setting, type TextComponent } from 'obsidian';
import { getSettings, updateSettings } from '../Config/Settings';
import {
    type DiaryDateMode,
    type TaskDateRule,
    type TaskDateRuleField,
    createEmptyTaskDateRule,
} from '../Config/TaskDateRule';
import { i18n } from '../i18n/i18n';
import { applyTaskDateRulesToLine } from './TaskDateRules';

const fields: TaskDateRuleField[] = ['created', 'start', 'scheduled', 'due'];

export class DateRulesModal extends Modal {
    private readonly onSaveSettings: () => Promise<void>;
    private rules: TaskDateRule[];
    private diaryDateMode: DiaryDateMode;
    private previewFolder: string;
    private previewTag: string;
    private previewTitle = i18n.t('taskDateRules.preview.exampleTitle');
    private previewDiaryDate = '';
    private rulesEl!: HTMLElement;
    private previewEl!: HTMLElement;

    constructor(app: App, onSaveSettings: () => Promise<void>) {
        super(app);
        this.onSaveSettings = onSaveSettings;
        this.rules = getSettings().taskDateRules.map((rule) => ({ ...rule }));
        this.diaryDateMode = getSettings().diaryDateMode;
        this.previewFolder = this.rules[0]?.folder ?? '';
        this.previewTag = this.rules[0]?.tag || i18n.t('taskDateRules.preview.exampleTag');
    }

    onOpen(): void {
        this.setTitle(i18n.t('taskDateRules.title'));
        this.modalEl.addClass('tasks-date-rules-modal');
        this.contentEl.empty();
        this.contentEl.createEl('p', { text: i18n.t('taskDateRules.description') });

        new Setting(this.contentEl)
            .setName(i18n.t('taskDateRules.diaryDateMode.name'))
            .setDesc(i18n.t('taskDateRules.diaryDateMode.description'))
            .addDropdown((dropdown) => {
                dropdown.selectEl.setAttribute('aria-label', i18n.t('taskDateRules.diaryDateMode.name'));
                dropdown
                    .addOption('infer', i18n.t('taskDateRules.diaryDateMode.options.infer'))
                    .addOption('write', i18n.t('taskDateRules.diaryDateMode.options.write'))
                    .setValue(this.diaryDateMode)
                    .onChange((value) => {
                        this.diaryDateMode = value as DiaryDateMode;
                        this.renderPreview();
                    });
            });

        const body = this.contentEl.createDiv({ cls: 'tasks-date-rules-body' });
        const editor = body.createDiv({ cls: 'tasks-date-rules-editor' });
        editor.createEl('p', { cls: 'setting-item-description', text: i18n.t('taskDateRules.actionHelp') });
        this.rulesEl = editor.createDiv({ cls: 'tasks-date-rules' });
        this.renderRules();

        new Setting(editor).addButton((button) =>
            button.setButtonText(i18n.t('taskDateRules.addRule')).onClick(() => {
                this.rules.push(createEmptyTaskDateRule());
                this.renderRules();
            }),
        );

        this.renderPreviewPanel(body);

        const error = this.contentEl.createDiv({ cls: 'tasks-preferences-error', attr: { role: 'alert' } });
        const actions = new Setting(this.contentEl);
        actions.settingEl.addClass('tasks-date-rules-actions');
        actions
            .addButton((button) => {
                button
                    .setButtonText(i18n.t('common.save'))
                    .setCta()
                    .onClick(async () => {
                        if (button.buttonEl.disabled) return;
                        error.empty();
                        const prior = getSettings();
                        const locked = [
                            body,
                            actions.settingEl,
                            ...Array.from(this.contentEl.querySelectorAll<HTMLElement>('.setting-item select')),
                        ];
                        locked.forEach((element) => (element.inert = true));
                        button.setDisabled(true);
                        const pending = updateSettings({
                            taskDateRules: this.rules.map((rule) => ({ ...rule })),
                            diaryDateMode: this.diaryDateMode,
                        });
                        try {
                            await this.onSaveSettings();
                            this.close();
                        } catch {
                            const current = getSettings();
                            updateSettings({
                                ...(current.taskDateRules === pending.taskDateRules && {
                                    taskDateRules: prior.taskDateRules,
                                }),
                                ...(current.diaryDateMode === pending.diaryDateMode && {
                                    diaryDateMode: prior.diaryDateMode,
                                }),
                            });
                            error.setText(i18n.t('taskEditor.fieldOptions.saveFailed'));
                            error.scrollIntoView({ block: 'nearest' });
                        } finally {
                            button.setDisabled(false);
                            locked.forEach((element) => (element.inert = false));
                        }
                    });
            })
            .addButton((button) => button.setButtonText(i18n.t('common.cancel')).onClick(() => this.close()));
    }

    onClose(): void {
        this.contentEl.empty();
    }

    private renderRules(): void {
        this.rulesEl.empty();
        this.rules.forEach((rule, index) => {
            const section = this.rulesEl.createDiv({ cls: 'tasks-date-rule' });
            const label = i18n.t('taskDateRules.rule', { number: index + 1 });
            const heading = new Setting(section).setName(label);
            heading
                .addButton((button) =>
                    button
                        .setIcon('arrow-up')
                        .setTooltip(i18n.t('taskDateRules.moveUp'))
                        .setDisabled(index === 0)
                        .onClick(() => this.moveRule(index, index - 1)),
                )
                .addButton((button) =>
                    button
                        .setIcon('arrow-down')
                        .setTooltip(i18n.t('taskDateRules.moveDown'))
                        .setDisabled(index === this.rules.length - 1)
                        .onClick(() => this.moveRule(index, index + 1)),
                )
                .addButton((button) =>
                    button
                        .setIcon('trash')
                        .setTooltip(i18n.t('taskDateRules.removeRule'))
                        .onClick(() => {
                            this.rules.splice(index, 1);
                            this.renderRules();
                        }),
                );

            heading.controlEl.querySelectorAll('button').forEach((button, position) => {
                const actions = [
                    i18n.t('taskDateRules.moveUp'),
                    i18n.t('taskDateRules.moveDown'),
                    i18n.t('taskDateRules.removeRule'),
                ];
                button.setAttribute('aria-label', label + ' — ' + actions[position]);
            });
            section.createEl('h4', { text: i18n.t('taskDateRules.matchHeading') });
            this.addRuleTextInput(
                section,
                rule,
                'folder',
                i18n.t('taskDateRules.folder'),
                i18n.t('taskDateRules.folderPlaceholder'),
            );
            this.addRuleTextInput(
                section,
                rule,
                'tag',
                i18n.t('taskDateRules.tag'),
                i18n.t('taskDateRules.preview.exampleTag'),
            );
            section.createEl('h4', { text: i18n.t('taskDateRules.datesHeading') });
            for (const field of fields) {
                this.addRuleTextInput(
                    section,
                    rule,
                    field,
                    i18n.t(`taskDateRules.fields.${field}`),
                    i18n.t('taskDateRules.actionPlaceholder'),
                );
            }
        });
        this.renderPreview();
    }

    private addRuleTextInput(
        parent: HTMLElement,
        rule: TaskDateRule,
        key: keyof TaskDateRule,
        name: string,
        placeholder: string,
    ): void {
        const setting = new Setting(parent).setName(name);
        setting.settingEl.dataset.taskDateRuleField = key;
        setting.addText((text) => {
            text.inputEl.setAttribute('aria-label', name);
            text.setPlaceholder(placeholder)
                .setValue(rule[key])
                .onChange((value) => {
                    rule[key] = value;
                    this.renderPreview();
                });
        });
    }

    private moveRule(from: number, to: number): void {
        if (to < 0 || to >= this.rules.length) {
            return;
        }
        const [rule] = this.rules.splice(from, 1);
        this.rules.splice(to, 0, rule);
        this.renderRules();
    }

    private renderPreviewPanel(parent: HTMLElement): void {
        const panel = parent.createDiv({ cls: 'tasks-date-rule-preview' });
        panel.createEl('h3', { text: i18n.t('taskDateRules.preview.title') });
        panel.createEl('p', { cls: 'setting-item-description', text: i18n.t('taskDateRules.preview.description') });
        this.addPreviewInput(
            panel,
            'previewFolder',
            i18n.t('taskDateRules.folder'),
            i18n.t('taskDateRules.folderPlaceholder'),
        );
        this.addPreviewInput(
            panel,
            'previewTag',
            i18n.t('taskDateRules.tag'),
            i18n.t('taskDateRules.preview.exampleTag'),
        );
        this.addPreviewInput(
            panel,
            'previewTitle',
            i18n.t('taskDateRules.preview.taskTitle'),
            i18n.t('taskDateRules.preview.exampleTitle'),
        );
        this.addPreviewInput(panel, 'previewDiaryDate', i18n.t('taskDateRules.preview.diaryDate'), 'YYYY-MM-DD');
        this.previewEl = panel.createEl('pre', { cls: 'tasks-date-rule-preview-result' });
        this.renderPreview();
    }

    private addPreviewInput(
        parent: HTMLElement,
        key: 'previewFolder' | 'previewTag' | 'previewTitle' | 'previewDiaryDate',
        name: string,
        placeholder: string,
    ): void {
        const value = this[key];
        const setting = new Setting(parent).setName(name);
        setting.settingEl.dataset.taskDateRulePreviewField = key;
        setting.addText((text: TextComponent) => {
            text.inputEl.setAttribute('aria-label', name);
            text.setValue(value)
                .setPlaceholder(placeholder)
                .onChange((updated) => {
                    this[key] = updated;
                    this.renderPreview();
                });
        });
    }

    private renderPreview(): void {
        if (!this.previewEl) {
            return;
        }
        const folder = this.previewFolder.trim().replace(/^\/+|\/+$/g, '');
        const filePath = `${folder ? `${folder}/` : ''}preview.md`;
        const diaryDate = /^\d{4}-\d{2}-\d{2}$/.test(this.previewDiaryDate) ? this.previewDiaryDate : null;
        const tag = this.previewTag.trim();
        const title = this.previewTitle.trim() || i18n.t('taskDateRules.preview.exampleTitle');
        const line = tag ? `- [ ] ${title} #${tag.replace(/^#/, '')}` : `- [ ] ${title}`;
        const settings = getSettings();
        const result = applyTaskDateRulesToLine({
            line,
            filePath,
            rules: this.rules,
            dateInputOrder: settings.dateInputOrder,
            diaryDateMode: this.diaryDateMode,
            diaryDate,
            referenceDate: new Date(),
        });
        const applied = Object.entries(result.applied).map(([field, decision]) => {
            const rule =
                decision?.ruleIndex === undefined
                    ? i18n.t('taskDateRules.preview.global')
                    : i18n.t('taskDateRules.rule', { number: decision.ruleIndex + 1 });
            return `${i18n.t(`taskDateRules.fields.${field}`)} ← ${rule}: ${decision?.value ?? 'none'}`;
        });
        this.previewEl.setText(
            `${applied.length ? applied.join('\n') : i18n.t('taskDateRules.preview.noRule')}
${i18n.t('taskDateRules.preview.markdown')}
${result.line}`,
        );
    }
}

import { ButtonComponent, Modal, Setting, TextComponent } from 'obsidian';
import type { Plugin } from 'obsidian';
import { StatusConfiguration, StatusType } from '../Statuses/StatusConfiguration';
import { StatusValidator } from '../Statuses/StatusValidator';
import { Status } from '../Statuses/Status';
import { i18n } from '../i18n/i18n';

const validator = new StatusValidator();

export class CustomStatusModal extends Modal {
    statusSymbol: string;
    statusName: string;
    statusNextSymbol: string;
    statusAvailableAsCommand: boolean;
    type: StatusType;

    saved: boolean = false;
    error: boolean = false;
    private isCoreStatus: boolean;
    constructor(
        public plugin: Plugin,
        statusType: StatusConfiguration,
        isCoreStatus: boolean,
    ) {
        super(plugin.app);
        this.setTitle(
            isCoreStatus
                ? i18n.t('modals.customStatusModal.title.editCoreStatus')
                : i18n.t('modals.customStatusModal.title.editCustomStatus'),
        );
        this.statusSymbol = statusType.symbol;
        this.statusName = statusType.name;
        this.statusNextSymbol = statusType.nextStatusSymbol;
        this.statusAvailableAsCommand = statusType.availableAsCommand;
        this.type = statusType.type;
        this.isCoreStatus = isCoreStatus;
    }

    /**
     * Return a {@link StatusConfiguration} from the modal's contents
     */
    public statusConfiguration() {
        return new StatusConfiguration(
            this.statusSymbol,
            this.statusName,
            this.statusNextSymbol,
            this.statusAvailableAsCommand,
            this.type,
        );
    }

    display() {
        const { contentEl } = this;

        contentEl.empty();

        const settingDiv = contentEl.createDiv({ cls: 'tasks-status-editor' });
        const isNew = !this.isCoreStatus && !this.statusSymbol && !this.statusName && !this.statusNextSymbol;
        if (isNew) this.setTitle(i18n.t('settings.statuses.buttons.addStatus'));

        let statusSymbolText: TextComponent;
        new Setting(settingDiv)
            .setName(i18n.t('modals.customStatusModal.editStatusSymbol.name'))
            .setDesc(i18n.t('modals.customStatusModal.editStatusSymbol.description'))
            .addText((text) => {
                statusSymbolText = text;
                text.inputEl.setAttribute('aria-label', i18n.t('modals.customStatusModal.editStatusSymbol.name'));
                text.setValue(this.statusSymbol).onChange((v) => {
                    this.statusSymbol = v;
                    CustomStatusModal.setValid(
                        text,
                        validator.validateSymbol(this.statusConfiguration()),
                        'editStatusSymbol',
                    );
                });
            })
            .setDisabled(this.isCoreStatus)
            .then(() => {
                if (!isNew)
                    CustomStatusModal.setValid(
                        statusSymbolText,
                        validator.validateSymbol(this.statusConfiguration()),
                        'editStatusSymbol',
                    );
            });

        let statusNameText: TextComponent;
        new Setting(settingDiv)
            .setName(i18n.t('modals.customStatusModal.editStatusName.name'))
            .setDesc(i18n.t('modals.customStatusModal.editStatusName.description'))
            .addText((text) => {
                statusNameText = text;
                text.inputEl.setAttribute('aria-label', i18n.t('modals.customStatusModal.editStatusName.name'));
                text.setValue(this.statusName).onChange((v) => {
                    this.statusName = v;
                    CustomStatusModal.setValid(
                        text,
                        validator.validateName(this.statusConfiguration()),
                        'editStatusName',
                    );
                });
            })
            .then(() => {
                if (!isNew)
                    CustomStatusModal.setValid(
                        statusNameText,
                        validator.validateName(this.statusConfiguration()),
                        'editStatusName',
                    );
            });

        let statusNextSymbolText: TextComponent;
        new Setting(settingDiv)
            .setName(i18n.t('modals.customStatusModal.editNextStatusSymbol.name'))
            .setDesc(i18n.t('modals.customStatusModal.editNextStatusSymbol.description'))
            .addText((text) => {
                statusNextSymbolText = text;
                text.inputEl.setAttribute('aria-label', i18n.t('modals.customStatusModal.editNextStatusSymbol.name'));
                text.setValue(this.statusNextSymbol).onChange((v) => {
                    this.statusNextSymbol = v;
                    CustomStatusModal.setValid(
                        text,
                        validator.validateNextSymbol(this.statusConfiguration()),
                        'editNextStatusSymbol',
                    );
                });
            })
            .then(() => {
                if (!isNew)
                    CustomStatusModal.setValid(
                        statusNextSymbolText,
                        validator.validateNextSymbol(this.statusConfiguration()),
                        'editNextStatusSymbol',
                    );
            });

        new Setting(settingDiv)
            .setName(i18n.t('modals.customStatusModal.editStatusType.name'))
            .setDesc(i18n.t('modals.customStatusModal.editStatusType.description'))
            .addDropdown((dropdown) => {
                const types = [
                    StatusType.TODO,
                    StatusType.IN_PROGRESS,
                    StatusType.ON_HOLD,
                    StatusType.DONE,
                    StatusType.CANCELLED,
                    StatusType.NON_TASK,
                ];
                const typeLabels: Partial<Record<StatusType, string>> = {
                    [StatusType.TODO]: i18n.t('taskEditor.standardStatus.todo'),
                    [StatusType.IN_PROGRESS]: i18n.t('taskEditor.standardStatus.inProgress'),
                    [StatusType.ON_HOLD]: i18n.t('modals.customStatusModal.onHold'),
                    [StatusType.DONE]: i18n.t('taskEditor.standardStatus.done'),
                    [StatusType.CANCELLED]: i18n.t('taskEditor.standardStatus.cancelled'),
                    [StatusType.NON_TASK]: i18n.t('modals.customStatusModal.nonTask'),
                };
                dropdown.selectEl.setAttribute('aria-label', i18n.t('modals.customStatusModal.editStatusType.name'));
                types.forEach((s) => dropdown.addOption(s, typeLabels[s] ?? s));
                dropdown.setValue(this.type).onChange((v) => {
                    this.type = Status.getTypeFromStatusTypeString(v);
                });
            });

        if (Status.tasksPluginCanCreateCommandsForStatuses()) {
            // This feature is disabled as not-yet implemented.
            // But we will apply the translation string now, for possible later use.
            new Setting(settingDiv)
                .setName(i18n.t('modals.customStatusModal.editAvailableAsCommand.name'))
                .setDesc(i18n.t('modals.customStatusModal.editAvailableAsCommand.description'))
                .addToggle((toggle) => {
                    toggle.setValue(this.statusAvailableAsCommand).onChange(async (value) => {
                        this.statusAvailableAsCommand = value;
                    });
                });
        }

        const buttonContainerEl = contentEl.createDiv({ cls: 'modal-button-container' });
        new ButtonComponent(buttonContainerEl).setButtonText(i18n.t('common.cancel')).onClick(() => {
            this.saved = false;
            this.close();
        });
        new ButtonComponent(buttonContainerEl)
            .setButtonText(i18n.t('common.save'))
            .setCta()
            .onClick(() => {
                const config = this.statusConfiguration();
                CustomStatusModal.setValid(statusSymbolText, validator.validateSymbol(config), 'editStatusSymbol');
                CustomStatusModal.setValid(statusNameText, validator.validateName(config), 'editStatusName');
                CustomStatusModal.setValid(
                    statusNextSymbolText,
                    validator.validateNextSymbol(config),
                    'editNextStatusSymbol',
                );
                const firstError = settingDiv.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
                if (firstError) {
                    firstError.focus();
                    return;
                }
                this.saved = true;
                this.close();
            });
    }

    onOpen() {
        this.display();
    }

    private static setValid(
        text: TextComponent,
        messages: string[],
        key: 'editStatusSymbol' | 'editStatusName' | 'editNextStatusSymbol',
    ) {
        const input = text.inputEl;
        const id = 'tasks-status-error-' + key;
        const info = input.closest('.setting-item')?.querySelector<HTMLElement>('.setting-item-info');
        const error =
            info?.querySelector<HTMLElement>('.tasks-preferences-error') ??
            info?.createDiv({ cls: 'tasks-preferences-error', attr: { role: 'status', id } });
        const invalid = messages.length > 0;
        input.classList.toggle('tasks-settings-is-invalid', invalid);
        input.setAttribute('aria-invalid', String(invalid));
        if (invalid) {
            input.setAttribute('aria-errormessage', id);
            error?.setText(
                key === 'editStatusName'
                    ? i18n.t('modals.customStatusModal.invalidName')
                    : i18n.t('modals.customStatusModal.invalidSymbol'),
            );
        } else {
            input.removeAttribute('aria-errormessage');
            error?.empty();
        }
    }
}

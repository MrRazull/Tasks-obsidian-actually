using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace ObsidianInstaller
{
    internal static class InstallerUi
    {
        public static int Run(PluginBundle bundle, IList<Vault> vaults)
        {
            if (bundle == null)
                throw new ArgumentNullException("bundle");

            var available = NonNullVaults(vaults);
            if (available.Count == 1)
                return InstallKnownVault(bundle, available[0]);

            using (var dialog = new InstallDialog(bundle, available))
            {
                return dialog.ShowDialog() == DialogResult.OK ? 0 : 1;
            }
        }

        private static IList<Vault> NonNullVaults(IList<Vault> vaults)
        {
            var result = new List<Vault>();
            if (vaults == null)
                return result;

            for (var index = 0; index < vaults.Count; index++)
            {
                if (vaults[index] != null)
                    result.Add(vaults[index]);
            }

            return result;
        }

        private static int InstallKnownVault(PluginBundle bundle, Vault knownVault)
        {
            try
            {
                var path = !String.IsNullOrWhiteSpace(knownVault.Config)
                    ? knownVault.Config
                    : knownVault.Root;
                var vault = Vaults.Open(path);
                return InstallAndReport(bundle, vault, null);
            }
            catch (Exception error)
            {
                ShowInstallError(bundle, error.Message, null);
                return 1;
            }
        }

        private static int InstallAndReport(PluginBundle bundle, Vault vault, IWin32Window owner)
        {
            try
            {
                var wasInstalled = HasPluginDirectory(bundle, vault);
                var result = Installation.Install(bundle, vault);
                ShowInstallResult(bundle, vault, result, wasInstalled, owner);
                return 0;
            }
            catch (Exception error)
            {
                ShowInstallError(bundle, error.Message, owner);
                return 1;
            }
        }

        private static bool HasPluginDirectory(PluginBundle bundle, Vault vault)
        {
            if (String.IsNullOrWhiteSpace(vault.Config) || String.IsNullOrWhiteSpace(bundle.Id))
                return false;

            var pluginDirectory = Path.Combine(vault.Config, "plugins", bundle.Id);
            return Directory.Exists(pluginDirectory);
        }

        private static void ShowInstallResult(
            PluginBundle bundle,
            Vault vault,
            InstallResult result,
            bool wasInstalled,
            IWin32Window owner)
        {
            var name = String.IsNullOrWhiteSpace(bundle.Name) ? "Плагин Obsidian" : bundle.Name;
            var version = String.IsNullOrWhiteSpace(bundle.Version) ? "" : " " + bundle.Version;
            string message;

            if (!result.Changed)
            {
                message = name + version + " уже установлен: файлы не изменялись.";
            }
            else if (wasInstalled)
            {
                message = name + version + " обновлён.\nПерезапустите Obsidian, чтобы загрузить новую версию.";
            }
            else
            {
                message = name + version + " установлен.\nОткройте Obsidian и включите плагин в настройках, если он ещё не включён.";
            }

            if (!String.IsNullOrWhiteSpace(vault.Root))
                message += "\n\nХранилище: " + vault.Root;

            if (!String.IsNullOrWhiteSpace(result.BackupDirectory))
                message += "\n\nРезервная копия: " + result.BackupDirectory;

            MessageBox.Show(
                owner,
                message,
                "Установка " + name,
                MessageBoxButtons.OK,
                MessageBoxIcon.Information);
        }

        private static void ShowInstallError(PluginBundle bundle, string message, IWin32Window owner)
        {
            var name = bundle == null || String.IsNullOrWhiteSpace(bundle.Name)
                ? "плагина Obsidian"
                : bundle.Name;
            if (String.IsNullOrWhiteSpace(message))
                message = "Не удалось завершить установку.";

            MessageBox.Show(
                owner,
                message,
                "Не удалось установить " + name,
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }

        private sealed class InstallDialog : Form
        {
            private readonly PluginBundle _bundle;
            private readonly ComboBox _pathBox;
            private readonly Label _statusLabel;

            public InstallDialog(PluginBundle bundle, IList<Vault> vaults)
            {
                _bundle = bundle;

                Text = "Установка плагина Obsidian";
                AccessibleName = Text;
                AccessibleRole = AccessibleRole.Dialog;
                StartPosition = FormStartPosition.CenterScreen;
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                MinimizeBox = false;
                ShowIcon = false;
                ShowInTaskbar = false;
                AutoScaleMode = AutoScaleMode.Dpi;
                AutoScaleDimensions = new SizeF(96F, 96F);
                ClientSize = new Size(560, 236);

                var layout = new TableLayoutPanel();
                layout.Dock = DockStyle.Fill;
                layout.Padding = new Padding(18);
                layout.ColumnCount = 1;
                layout.RowCount = 6;
                layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
                for (var row = 0; row < layout.RowCount; row++)
                    layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));

                var title = new Label();
                title.AutoSize = true;
                title.Dock = DockStyle.Fill;
                title.Text = "Установить " + bundle.Name + " " + bundle.Version;
                title.Font = new Font(Font, FontStyle.Bold);
                title.AccessibleRole = AccessibleRole.StaticText;
                title.AccessibleName = title.Text;
                title.Margin = new Padding(0, 0, 0, 5);

                var instructions = new Label();
                instructions.AutoSize = true;
                instructions.Dock = DockStyle.Fill;
                instructions.MaximumSize = new Size(520, 0);
                instructions.Text = "Выберите найденное хранилище или укажите путь вручную. Можно вставить путь из буфера обмена.";
                instructions.AccessibleRole = AccessibleRole.StaticText;
                instructions.Margin = new Padding(0, 0, 0, 9);

                var pathLabel = new Label();
                pathLabel.AutoSize = true;
                pathLabel.Text = "Хранилище Obsidian";
                pathLabel.AccessibleName = pathLabel.Text;
                pathLabel.AccessibleRole = AccessibleRole.StaticText;
                pathLabel.Margin = new Padding(0, 0, 0, 4);

                _pathBox = new ComboBox();
                _pathBox.Dock = DockStyle.Fill;
                _pathBox.DropDownStyle = ComboBoxStyle.DropDown;
                _pathBox.IntegralHeight = false;
                _pathBox.MaxDropDownItems = 10;
                _pathBox.TabIndex = 0;
                _pathBox.AccessibleName = "Путь к хранилищу Obsidian";
                _pathBox.AccessibleDescription = "Выберите хранилище из списка или введите путь к нему.";
                _pathBox.Margin = new Padding(0, 0, 8, 0);

                if (vaults != null)
                {
                    for (var index = 0; index < vaults.Count; index++)
                    {
                        if (vaults[index] != null)
                            _pathBox.Items.Add(vaults[index]);
                    }
                }

                var browseButton = new Button();
                browseButton.AutoSize = true;
                browseButton.MinimumSize = new Size(88, 0);
                browseButton.Text = "Обзор…";
                browseButton.UseVisualStyleBackColor = true;
                browseButton.TabIndex = 1;
                browseButton.AccessibleName = "Обзор папок";
                browseButton.Click += BrowseClicked;

                var pathRow = new TableLayoutPanel();
                pathRow.AutoSize = true;
                pathRow.Dock = DockStyle.Fill;
                pathRow.ColumnCount = 2;
                pathRow.RowCount = 1;
                pathRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
                pathRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
                pathRow.RowStyles.Add(new RowStyle(SizeType.AutoSize));
                pathRow.Controls.Add(_pathBox, 0, 0);
                pathRow.Controls.Add(browseButton, 1, 0);
                pathRow.Margin = new Padding(0, 0, 0, 4);

                _statusLabel = new Label();
                _statusLabel.AutoSize = true;
                _statusLabel.Dock = DockStyle.Fill;
                _statusLabel.MaximumSize = new Size(520, 0);
                _statusLabel.AccessibleName = "Проверка пути";
                _statusLabel.AccessibleRole = AccessibleRole.Alert;
                _statusLabel.AccessibleDescription = "Здесь появится сообщение об ошибке.";
                _statusLabel.Margin = new Padding(0, 3, 0, 0);

                var installButton = new Button();
                installButton.AutoSize = true;
                installButton.MinimumSize = new Size(100, 0);
                installButton.Text = "Установить";
                installButton.UseVisualStyleBackColor = true;
                installButton.TabIndex = 2;
                installButton.AccessibleName = "Установить плагин";
                installButton.Click += InstallClicked;

                var cancelButton = new Button();
                cancelButton.AutoSize = true;
                cancelButton.MinimumSize = new Size(88, 0);
                cancelButton.Text = "Отмена";
                cancelButton.UseVisualStyleBackColor = true;
                cancelButton.DialogResult = DialogResult.Cancel;
                cancelButton.TabIndex = 3;
                cancelButton.AccessibleName = "Отмена установки";

                var actions = new FlowLayoutPanel();
                actions.AutoSize = true;
                actions.AutoSizeMode = AutoSizeMode.GrowAndShrink;
                actions.Dock = DockStyle.Right;
                actions.FlowDirection = FlowDirection.LeftToRight;
                actions.WrapContents = false;
                actions.Controls.Add(cancelButton);
                actions.Controls.Add(installButton);
                actions.Margin = new Padding(0, 10, 0, 0);

                layout.Controls.Add(title, 0, 0);
                layout.Controls.Add(instructions, 0, 1);
                layout.Controls.Add(pathLabel, 0, 2);
                layout.Controls.Add(pathRow, 0, 3);
                layout.Controls.Add(_statusLabel, 0, 4);
                layout.Controls.Add(actions, 0, 5);
                Controls.Add(layout);

                AcceptButton = installButton;
                CancelButton = cancelButton;
                _pathBox.TextChanged += PathTextChanged;
            }

            private void BrowseClicked(object sender, EventArgs e)
            {
                using (var picker = new FolderBrowserDialog())
                {
                    picker.Description = "Выберите папку хранилища Obsidian или папку его настроек.";
                    picker.ShowNewFolderButton = false;

                    var initialPath = GetSelectedPath();
                    if (!String.IsNullOrWhiteSpace(initialPath) && Directory.Exists(initialPath))
                        picker.SelectedPath = initialPath;

                    if (picker.ShowDialog(this) == DialogResult.OK)
                        _pathBox.Text = picker.SelectedPath;
                }
            }

            private void InstallClicked(object sender, EventArgs e)
            {
                ClearStatus();

                Vault vault;
                try
                {
                    vault = Vaults.Open(GetSelectedPath());
                }
                catch (Exception error)
                {
                    SetStatus(error.Message);
                    _pathBox.Focus();
                    return;
                }

                try
                {
                    var wasInstalled = HasPluginDirectory(_bundle, vault);
                    var result = Installation.Install(_bundle, vault);
                    ShowInstallResult(_bundle, vault, result, wasInstalled, this);
                    DialogResult = DialogResult.OK;
                    Close();
                }
                catch (Exception error)
                {
                    ShowInstallError(_bundle, error.Message, this);
                }
            }

            private string GetSelectedPath()
            {
                var selectedVault = _pathBox.SelectedItem as Vault;
                if (selectedVault != null &&
                    String.Equals(_pathBox.Text, selectedVault.ToString(), StringComparison.OrdinalIgnoreCase))
                {
                    return !String.IsNullOrWhiteSpace(selectedVault.Config)
                        ? selectedVault.Config
                        : selectedVault.Root;
                }

                return _pathBox.Text;
            }

            private void PathTextChanged(object sender, EventArgs e)
            {
                ClearStatus();
            }

            private void SetStatus(string message)
            {
                _statusLabel.Text = String.IsNullOrWhiteSpace(message)
                    ? "Не удалось проверить путь к хранилищу."
                    : message;
                _statusLabel.ForeColor = Color.Firebrick;
                _statusLabel.AccessibleDescription = _statusLabel.Text;
            }

            private void ClearStatus()
            {
                if (_statusLabel == null)
                    return;

                _statusLabel.Text = "";
                _statusLabel.ForeColor = SystemColors.ControlText;
                _statusLabel.AccessibleDescription = "Здесь появится сообщение об ошибке.";
            }
        }
    }
}

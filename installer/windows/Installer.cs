using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ObsidianInstaller
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                if (args.Length == 0)
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    return InstallerUi.Run(PluginBundle.Load(), Vaults.Discover());
                }

                if (args.Length == 1 && args[0] == "--list-vaults")
                {
                    var vaults = Vaults.Discover();
                    var mode = vaults.Count == 1 ? "auto" : vaults.Count > 1 ? "choose" : "browse";
                    WriteOutput(new JavaScriptSerializer().Serialize(new
                    {
                        mode,
                        vaults = vaults.Select(vault => new { path = vault.Root, config = vault.Config }).ToArray()
                    }));
                    return 0;
                }

                if (args.Length == 2 && args[0] == "--vault")
                {
                    var result = Installation.Install(PluginBundle.Load(), Vaults.Open(args[1]));
                    WriteOutput(new JavaScriptSerializer().Serialize(new
                    {
                        changed = result.Changed,
                        backup = result.BackupDirectory
                    }));
                    return 0;
                }

                WriteOutput("Использование: --vault \"путь\" или --list-vaults.", error: true);
                return 2;
            }
            catch (Exception error)
            {
                if (args.Length == 0)
                    MessageBox.Show(error.Message, "Установка плагина Obsidian",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                else
                    WriteOutput(error.Message, error: true);
                return 1;
            }
        }

        private static void WriteOutput(string text, bool error = false)
        {
            var stream = error ? Console.OpenStandardError() : Console.OpenStandardOutput();
            using (var writer = new StreamWriter(stream, new UTF8Encoding(false)))
                writer.WriteLine(text);
        }
    }

    internal sealed class PluginBundle
    {
        public string Id { get; private set; }
        public string Name { get; private set; }
        public string Version { get; private set; }
        public IList<PayloadFile> Files { get; private set; }

        public static PluginBundle Load()
        {
            // Write the manifest last so a new plugin is discoverable only after its runtime is in place.
            var files = new[] { "main.js", "styles.css", "manifest.json" }.Select(ReadResource).ToArray();
            var manifest = JsonObjects.Parse(Encoding.UTF8.GetString(files[2].Bytes).TrimStart('\uFEFF'));
            var id = JsonObjects.StringValue(manifest, "id");
            var name = JsonObjects.StringValue(manifest, "name");
            var version = JsonObjects.StringValue(manifest, "version");
            if (!Regex.IsMatch(id, @"\A[a-zA-Z0-9][a-zA-Z0-9_-]*\z") ||
                String.IsNullOrWhiteSpace(name) || String.IsNullOrWhiteSpace(version))
                throw new InvalidDataException("Встроенный пакет плагина повреждён.");
            return new PluginBundle { Id = id, Name = name, Version = version, Files = files };
        }

        private static PayloadFile ReadResource(string name)
        {
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var content = new MemoryStream())
            {
                if (resource == null || resource.Length == 0)
                    throw new InvalidDataException("Во встроенном пакете отсутствует " + name);
                resource.CopyTo(content);
                return new PayloadFile(name, content.ToArray());
            }
        }
    }

    internal sealed class PayloadFile
    {
        public readonly string Name;
        public readonly byte[] Bytes;
        public readonly string Hash;

        public PayloadFile(string name, byte[] bytes)
        {
            Name = name;
            Bytes = bytes;
            Hash = Digests.Bytes(bytes);
        }
    }

    internal static class JsonObjects
    {
        public static Dictionary<string, object> Parse(string content)
        {
            return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(content)
                ?? new Dictionary<string, object>();
        }

        public static string StringValue(Dictionary<string, object> map, string key)
        {
            object value;
            return map.TryGetValue(key, out value) ? (value as string ?? "") : "";
        }
    }

    internal sealed class Vault
    {
        public string Root { get; private set; }
        public string Config { get; private set; }

        public Vault(string root, string config)
        {
            Root = root;
            Config = config;
        }

        public override string ToString()
        {
            return String.Equals(Path.GetFileName(Config), ".obsidian", StringComparison.OrdinalIgnoreCase)
                ? Root : Config;
        }
    }

    internal static class Vaults
    {
        public static IList<Vault> Discover()
        {
            var appData = Environment.GetEnvironmentVariable("APPDATA");
            if (String.IsNullOrWhiteSpace(appData))
                appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);

            Dictionary<string, object> entries;
            try
            {
                var registry = JsonObjects.Parse(File.ReadAllText(Path.Combine(appData, "obsidian", "obsidian.json")));
                object value;
                entries = registry.TryGetValue("vaults", out value) ? value as Dictionary<string, object> : null;
            }
            catch (IOException) { return new List<Vault>(); }
            catch (UnauthorizedAccessException) { return new List<Vault>(); }
            catch (ArgumentException) { return new List<Vault>(); }
            catch (InvalidOperationException) { return new List<Vault>(); }
            if (entries == null)
                return new List<Vault>();

            var result = new Dictionary<string, Vault>(StringComparer.OrdinalIgnoreCase);
            foreach (var entry in entries.Values.OfType<Dictionary<string, object>>())
            {
                try
                {
                    var root = PathRules.FullDirectory(JsonObjects.StringValue(entry, "path"));
                    foreach (var vault in AtRoot(root))
                        result[vault.Config] = vault;
                }
                catch (IOException) { }
                catch (ArgumentException) { }
                catch (NotSupportedException) { }
                catch (UnauthorizedAccessException) { }
            }
            return result.Values.OrderBy(vault => vault.Config, StringComparer.OrdinalIgnoreCase).ToList();
        }

        public static Vault Open(string path)
        {
            var directory = PathRules.FullDirectory(path);
            if (!Directory.Exists(directory))
                throw new DirectoryNotFoundException("Папка хранилища не найдена.");
            if (IsConfig(directory) && PathRules.Check(directory, true))
                return new Vault(Path.GetDirectoryName(directory), directory);

            var choices = AtRoot(directory);
            if (choices.Count > 1)
                throw new ArgumentException("У хранилища несколько папок настроек. Выберите нужную в списке или укажите путь к ней.");
            if (choices.Count == 0)
                throw new DirectoryNotFoundException("Выберите папку открытого хотя бы один раз хранилища Obsidian.");
            return choices[0];
        }

        private static IList<Vault> AtRoot(string root)
        {
            var configurations = new List<Vault>();
            if (!Directory.Exists(root))
                return configurations;

            foreach (var directory in Directory.GetDirectories(root, ".*"))
            {
                if (IsConfig(directory) && PathRules.Check(directory, true))
                    configurations.Add(new Vault(root, directory));
            }
            return configurations;
        }

        private static bool IsConfig(string directory)
        {
            var name = Path.GetFileName(directory);
            if (String.Equals(name, ".obsidian", StringComparison.OrdinalIgnoreCase))
                return true;
            if (!name.StartsWith(".", StringComparison.Ordinal) || !File.Exists(Path.Combine(directory, "app.json")))
                return false;
            return new[] { "workspace.json", "workspace-mobile.json", "core-plugins.json", "community-plugins.json" }
                .Any(marker => File.Exists(Path.Combine(directory, marker)));
        }
    }

    internal static class PathRules
    {
        public static string FullDirectory(string input)
        {
            var path = input.Trim().Trim('"');
            if (!path.StartsWith(@"\\", StringComparison.Ordinal) &&
                !(path.Length > 2 && path[1] == ':' && (path[2] == '\\' || path[2] == '/')))
                throw new ArgumentException("Укажите полный путь к папке хранилища.");
            var full = Path.GetFullPath(path);
            return full == Path.GetPathRoot(full) ? full : full.TrimEnd('\\', '/');
        }

        public static bool Check(string path, bool directory)
        {
            FileAttributes attributes;
            try { attributes = File.GetAttributes(path); }
            catch (FileNotFoundException) { return false; }
            catch (DirectoryNotFoundException) { return false; }

            if ((attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Установка остановлена. Путь является ссылкой или перенаправлением.\n" + path);
            if (((attributes & FileAttributes.Directory) != 0) != directory)
                throw new IOException("По этому пути уже есть объект другого типа.\n" + path);
            return true;
        }
    }

    internal static class Digests
    {
        public static string Bytes(byte[] data)
        {
            using (var hash = SHA256.Create())
                return Hex(hash.ComputeHash(data));
        }

        public static string FileHash(string path)
        {
            using (var hash = SHA256.Create())
            using (var stream = File.OpenRead(path))
                return Hex(hash.ComputeHash(stream));
        }

        private static string Hex(byte[] hash) { return BitConverter.ToString(hash).Replace("-", ""); }
    }

    internal sealed class InstallResult
    {
        public bool Changed { get; private set; }
        public string BackupDirectory { get; private set; }

        public InstallResult(bool changed, string backupDirectory)
        {
            Changed = changed;
            BackupDirectory = backupDirectory;
        }
    }

    internal static class Installation
    {
        private sealed class Change
        {
            public readonly PayloadFile File;
            public readonly string Target;
            public readonly string Before;

            public Change(PayloadFile file, string destination)
            {
                File = file;
                Target = Path.Combine(destination, file.Name);
                Before = Snapshot(Target);
            }
        }

        public static InstallResult Install(PluginBundle bundle, Vault vault)
        {
            var fingerprint = Digests.Bytes(Encoding.UTF8.GetBytes(vault.Config.ToUpperInvariant()));
            using (var mutex = new Mutex(false, @"Local\ObsidianPluginInstaller-" + fingerprint))
            {
                bool acquired;
                try { acquired = mutex.WaitOne(TimeSpan.FromSeconds(10)); }
                catch (AbandonedMutexException) { acquired = true; }
                if (!acquired)
                    throw new IOException("Для этого хранилища уже запущена установка. Повторите после её завершения.");
                try { return Apply(bundle, vault); }
                finally { mutex.ReleaseMutex(); }
            }
        }

        private static InstallResult Apply(PluginBundle bundle, Vault vault)
        {
            if (!PathRules.Check(vault.Config, true))
                throw new DirectoryNotFoundException("Папка настроек Obsidian больше недоступна.");
            var plugins = Path.Combine(vault.Config, "plugins");
            var destination = Path.Combine(plugins, bundle.Id);
            var hadPlugins = PathRules.Check(plugins, true);
            var hadDestination = PathRules.Check(destination, true);
            CheckInstalledManifest(bundle, destination);

            var files = bundle.Files.Select(file => new Change(file, destination)).ToArray();
            var changes = files.Where(file => file.Before != file.File.Hash).ToArray();
            if (changes.Length == 0)
                return new InstallResult(false, null);

            var stage = Path.Combine(vault.Config, ".install-" + Guid.NewGuid().ToString("N"));
            var applied = new List<Change>();
            string backup = null;
            var completed = false;
            try
            {
                Directory.CreateDirectory(stage);
                foreach (var change in changes)
                {
                    var staged = Path.Combine(stage, change.File.Name);
                    File.WriteAllBytes(staged, change.File.Bytes);
                    VerifyHash(staged, change.File.Hash);
                }

                if (changes.Any(change => change.Before != null))
                    backup = SaveBackup(vault, bundle, files);

                Directory.CreateDirectory(destination);
                foreach (var change in changes)
                {
                    PathRules.Check(destination, true);
                    VerifyHash(change.Target, change.Before);
                    MoveIntoPlace(Path.Combine(stage, change.File.Name), change.Target, change.Before != null);
                    applied.Add(change);
                }

                foreach (var file in files)
                    VerifyHash(file.Target, file.File.Hash);

                completed = true;
                return new InstallResult(true, backup);
            }
            catch (Exception error)
            {
                var failures = RollBack(applied, backup, stage);
                var message = "Установка прервана.\n" + error.Message;
                if (failures.Count > 0)
                    message += "\n\nНе удалось восстановить: " + String.Join(", ", failures);
                if (backup != null)
                    message += "\n\nРезервная копия:\n" + backup;
                throw new IOException(message, error);
            }
            finally
            {
                foreach (var file in files)
                    TryDeleteFile(Path.Combine(stage, file.File.Name));
                TryDeleteEmpty(stage);

                if (!completed && !hadDestination)
                    TryDeleteEmpty(destination);
                if (!completed && !hadPlugins)
                    TryDeleteEmpty(plugins);
            }
        }

        private static void CheckInstalledManifest(PluginBundle bundle, string destination)
        {
            var path = Path.Combine(destination, "manifest.json");
            if (!PathRules.Check(path, false))
                return;

            var previous = JsonObjects.Parse(File.ReadAllText(path));
            if (JsonObjects.StringValue(previous, "id") != bundle.Id)
                throw new InvalidDataException("Папка назначения принадлежит другому плагину.\n" + destination);

            Version installed;
            Version candidate;
            if (Version.TryParse(JsonObjects.StringValue(previous, "version"), out installed) &&
                Version.TryParse(bundle.Version, out candidate) && installed > candidate)
                throw new InvalidDataException("В хранилище установлена более новая версия " + bundle.Name + " " + installed + ".");
        }

        private static string SaveBackup(Vault vault, PluginBundle bundle, IEnumerable<Change> files)
        {
            var local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (String.IsNullOrWhiteSpace(local))
                local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            var id = DateTime.UtcNow.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture) + "-" + Guid.NewGuid().ToString("N");
            var backup = Path.Combine(local, "Obsidian Plugin Backups", bundle.Id, id);
            Directory.CreateDirectory(backup);
            foreach (var file in files.Where(file => file.Before != null))
            {
                var saved = Path.Combine(backup, file.File.Name);
                File.Copy(file.Target, saved);
                VerifyHash(saved, file.Before);
            }
            File.WriteAllText(Path.Combine(backup, "vault.txt"), vault.Config, new UTF8Encoding(false));
            return backup;
        }

        private static IList<string> RollBack(List<Change> applied, string backup, string stage)
        {
            var failures = new List<string>();
            for (var index = applied.Count - 1; index >= 0; index--)
            {
                var change = applied[index];
                try
                {
                    VerifyHash(change.Target, change.File.Hash);
                    if (change.Before == null)
                    {
                        File.Delete(change.Target);
                    }
                    else
                    {
                        var restored = Path.Combine(stage, change.File.Name);
                        File.Copy(Path.Combine(backup, change.File.Name), restored);
                        VerifyHash(restored, change.Before);
                        MoveIntoPlace(restored, change.Target, true);
                    }
                    VerifyHash(change.Target, change.Before);
                }
                catch (Exception) { failures.Add(change.File.Name); }
            }
            return failures;
        }

        private static string Snapshot(string path)
        {
            return PathRules.Check(path, false) ? Digests.FileHash(path) : null;
        }

        private static void VerifyHash(string path, string expected)
        {
            if (Snapshot(path) != expected)
                throw new IOException("Файл изменился во время установки.\n" + path);
        }

        private static void MoveIntoPlace(string staging, string target, bool overwrite)
        {
            if (overwrite)
                File.Replace(staging, target, null);
            else
                File.Move(staging, target);
        }

        private static void TryDeleteEmpty(string path)
        {
            try { Directory.Delete(path); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        private static void TryDeleteFile(string path)
        {
            try { File.Delete(path); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}

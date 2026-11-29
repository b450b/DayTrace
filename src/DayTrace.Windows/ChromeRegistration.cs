using System;
using System.IO;
using System.Text.Json;
using System.Text.RegularExpressions;
using DayTrace.Core;
using Microsoft.Win32;

namespace DayTrace.Windows;

public static partial class ChromeRegistration
{
    private const string Key = @"Software\Google\Chrome\NativeMessagingHosts\" + BrowserBridge.HostName;

    [GeneratedRegex(@"\A[a-p]{32}\z")]
    private static partial Regex ExtensionId();
    [GeneratedRegex(@"\Achrome-extension://[a-p]{32}/\z")]
    private static partial Regex ExtensionOrigin();

    public static bool IsValidId(string id) => ExtensionId().IsMatch(id);

    public static void Register(string extensionId, string executablePath, string userDirectory)
    {
        if (!IsValidId(extensionId)) throw new ArgumentException("Invalid Chrome extension ID.", nameof(extensionId));
        var executable = Path.GetFullPath(executablePath);
        if (!File.Exists(executable)) throw new FileNotFoundException("Browser host is missing.", executable);
        Directory.CreateDirectory(userDirectory);
        var path = Path.Combine(userDirectory, "chrome-native-host.json");
        var staged = path + ".tmp";
        File.WriteAllText(staged, JsonSerializer.Serialize(new
        {
            name = BrowserBridge.HostName,
            description = "DayTrace Windows Native Messaging Host",
            path = executable,
            type = "stdio",
            allowed_origins = new[] { $"chrome-extension://{extensionId}/" }
        }));
        File.Move(staged, path, overwrite: true);
        using var key = Registry.CurrentUser.CreateSubKey(Key);
        key.SetValue("", path, RegistryValueKind.String);
    }

    public static bool Allows(string origin)
    {
        if (!ExtensionOrigin().IsMatch(origin)) return false;
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(Key);
            if (key?.GetValue(null) is not string path) return false;
            using var manifest = JsonDocument.Parse(File.ReadAllText(path));
            var root = manifest.RootElement;
            var origins = root.GetProperty("allowed_origins");
            return root.GetProperty("name").GetString() == BrowserBridge.HostName &&
                origins.GetArrayLength() == 1 && origins[0].GetString() == origin;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException
            or System.Collections.Generic.KeyNotFoundException or InvalidOperationException)
        {
            return false;
        }
    }

    public static void Unregister(string userDirectory)
    {
        var path = Path.Combine(userDirectory, "chrome-native-host.json");
        using (var key = Registry.CurrentUser.OpenSubKey(Key))
        {
            if (key?.GetValue(null) is not string current || !current.Equals(path, StringComparison.OrdinalIgnoreCase))
                return;
        }
        Registry.CurrentUser.DeleteSubKey(Key, throwOnMissingSubKey: false);
        File.Delete(path);
    }
}

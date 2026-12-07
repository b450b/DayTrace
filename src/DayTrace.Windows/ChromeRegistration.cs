using System;
using System.Collections.Generic;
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

    public static string? Restore(string executablePath, string userDirectory)
    {
        var path = ManifestPath(userDirectory);
        var registration = ReadManifest(path);
        if (registration is not { } saved) return null;

        if (File.Exists(executablePath))
        {
            using var key = Registry.CurrentUser.OpenSubKey(Key);
            var registeredPath = key?.GetValue(null) as string;
            if (!string.Equals(registeredPath, path, StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(saved.Executable, executablePath, StringComparison.OrdinalIgnoreCase))
                Register(saved.Id, executablePath, userDirectory);
        }

        return saved.Id;
    }

    public static void Register(string extensionId, string executablePath, string userDirectory)
    {
        if (!IsValidId(extensionId)) throw new ArgumentException("Invalid Chrome extension ID.", nameof(extensionId));
        var executable = Path.GetFullPath(executablePath);
        if (!File.Exists(executable)) throw new FileNotFoundException("Browser host is missing.", executable);
        Directory.CreateDirectory(userDirectory);
        var path = ManifestPath(userDirectory);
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
            return ReadManifest(path) is { } saved && origin == $"chrome-extension://{saved.Id}/";
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        {
            return false;
        }
    }

    public static void Unregister(string userDirectory)
    {
        var path = ManifestPath(userDirectory);
        using (var key = Registry.CurrentUser.OpenSubKey(Key))
        {
            if (key?.GetValue(null) is string current && current.Equals(path, StringComparison.OrdinalIgnoreCase))
                Registry.CurrentUser.DeleteSubKey(Key, throwOnMissingSubKey: false);
        }
        File.Delete(path);
    }

    private static string ManifestPath(string userDirectory) => Path.Combine(userDirectory, "chrome-native-host.json");

    private static (string Id, string Executable)? ReadManifest(string path)
    {
        try
        {
            using var manifest = JsonDocument.Parse(File.ReadAllText(path));
            var root = manifest.RootElement;
            var origins = root.GetProperty("allowed_origins");
            if (root.GetProperty("name").GetString() != BrowserBridge.HostName ||
                root.GetProperty("type").GetString() != "stdio" ||
                origins.GetArrayLength() != 1 || origins[0].GetString() is not string origin ||
                !ExtensionOrigin().IsMatch(origin) || root.GetProperty("path").GetString() is not string executable)
                return null;
            return (origin["chrome-extension://".Length..^1], executable);
        }
        catch (Exception error) when (error is FileNotFoundException or DirectoryNotFoundException or JsonException
            or KeyNotFoundException or InvalidOperationException)
        {
            return null;
        }
    }
}

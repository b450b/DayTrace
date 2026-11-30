using System;
using System.Linq;
using System.Text.RegularExpressions;

namespace DayTrace.Core;

public sealed record RecordingSettings(int IdleSeconds, string[] ExcludedApps, string[] ExcludedDomains, bool Dark)
{
    public static RecordingSettings Default { get; } = new(300, [], [], false);

    public bool Excludes(string app, string? domain) =>
        ExcludedApps.Contains(app, StringComparer.OrdinalIgnoreCase) ||
        (domain is not null && ExcludedDomains.Any(excluded =>
            domain.Equals(excluded, StringComparison.OrdinalIgnoreCase) ||
            domain.EndsWith("." + excluded, StringComparison.OrdinalIgnoreCase)));

    public static string NormalizeProcess(string process) =>
        process.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? process[..^4] : process;

    public static bool IsDomain(string value) => value.Length is > 0 and <= 253 &&
        Regex.IsMatch(value, @"\A[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant) &&
        !value.Contains("..", StringComparison.Ordinal) &&
        Uri.CheckHostName(value) is UriHostNameType.Dns or UriHostNameType.IPv4;
}

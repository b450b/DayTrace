using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using DayTrace.Core;

internal sealed partial class NativeSession
{
    private const int ProtocolVersion = 1;
    private const long MaxSafeInteger = 9007199254740991;
    private string? session;
    private long lastSequence;

    [GeneratedRegex(@"\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z")]
    private static partial Regex Id();
    [GeneratedRegex(@"\A[0-9]+(\.[0-9]+){0,3}\z")]
    private static partial Regex Version();
    [GeneratedRegex(@"[a-z][a-z\d+.-]*://|\b(?:https?|about|blob|data|file|javascript|mailto|view-source):", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Url();

    public async Task<object> AcceptAsync(string json, Func<BrowserSnapshot?, Task<bool>> forward)
    {
        JsonDocument document;
        try { document = JsonDocument.Parse(json); }
        catch (JsonException) { return Error("invalid_json", null); }

        using (document)
        {
            var input = document.RootElement;
            if (input.ValueKind != JsonValueKind.Object) return Error("invalid_message", null);
            var messageId = String(input, "messageId");
            var replyTo = ValidId(messageId) ? messageId : null;
            var protocol = Number(input, "protocolVersion");
            if (protocol is > 0 and <= MaxSafeInteger && protocol != ProtocolVersion)
                return Error("unsupported_version", replyTo);
            var sessionId = String(input, "sessionId");
            if (protocol != ProtocolVersion || replyTo is null || !ValidId(sessionId))
                return Error("invalid_message", replyTo);

            if (String(input, "type") == "hello")
            {
                var version = String(input, "extensionVersion");
                if (!Fields(input, "type", "protocolVersion", "messageId", "sessionId", "extensionVersion") ||
                    version is not { Length: <= 32 } || !Version().IsMatch(version))
                    return Error("invalid_message", replyTo);
                if (session is not null) return Error("unexpected_message", replyTo);
                if (!await forward(null)) return Error("desktop_unavailable", replyTo, true);
                session = sessionId;
                return new { protocolVersion = ProtocolVersion, type = "hello_ack", replyTo, hostVersion = "0.0.1", mode = "production" };
            }

            if (String(input, "type") != "browser.context" || !ParseSnapshot(input, out var snapshot))
                return Error("invalid_message", replyTo);
            var sequence = Number(input, "sequence")!.Value;
            if (session is null || session != sessionId || (lastSequence == 0 && String(input, "eventType") != "state_sync"))
                return Error("unexpected_message", replyTo);
            if (sequence <= lastSequence) return Error("invalid_sequence", replyTo);
            if (!await forward(snapshot)) return Error("desktop_unavailable", replyTo, true);
            lastSequence = sequence;
            return new { protocolVersion = ProtocolVersion, type = "ack", replyTo, status = "accepted" };
        }
    }

    private static bool ParseSnapshot(JsonElement input, out BrowserSnapshot snapshot)
    {
        snapshot = new BrowserSnapshot(null, null, null, null);
        if (!Fields(input, "type", "protocolVersion", "messageId", "sessionId", "sequence", "eventType",
            "occurredAtUtc", "browserState", "tabId", "windowId", "title", "domain", "continuity") ||
            Number(input, "sequence") is not (> 0 and <= MaxSafeInteger) ||
            !DateTimeOffset.TryParseExact(String(input, "occurredAtUtc"), "yyyy-MM-dd'T'HH:mm:ss.fff'Z'",
                CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out _))
            return false;

        var eventType = String(input, "eventType");
        var state = String(input, "browserState");
        if (String(input, "continuity") != (eventType == "state_sync" ? "resync" : "continuous")) return false;
        var stateMatches = eventType switch
        {
            "state_sync" => state is "focused" or "unfocused" or "unavailable",
            "activity_started" or "activity_changed" or "metadata_updated" => state == "focused",
            "activity_stopped" => state == "unfocused",
            "state_unavailable" => state == "unavailable",
            _ => false
        };
        if (!stateMatches) return false;
        if (state != "focused")
            return IsNull(input, "tabId") && IsNull(input, "windowId") && IsNull(input, "title") && IsNull(input, "domain");

        var title = String(input, "title");
        var domain = String(input, "domain");
        var tab = Number(input, "tabId");
        var window = Number(input, "windowId");
        if (tab is not (>= 0 and <= MaxSafeInteger) || window is not (>= 0 and <= MaxSafeInteger) ||
            (domain is null ? !IsNull(input, "domain") || title is not null : !ValidHost(domain)) ||
            (title is null ? !IsNull(input, "title") : string.IsNullOrWhiteSpace(title) || title.EnumerateRunes().Count() > 512 ||
                Url().IsMatch(title.Replace("\r", "").Replace("\n", "").Replace("\t", ""))))
            return false;
        snapshot = new BrowserSnapshot(tab, window, title, domain);
        return true;
    }

    private static bool ValidHost(string domain) => RecordingSettings.IsDomain(domain.TrimEnd('.')) ||
        (domain.StartsWith('[') && domain.EndsWith(']') &&
            System.Net.IPAddress.TryParse(domain[1..^1], out var ip) &&
            ip.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6);

    private static bool ValidId(string? id) => id is { Length: 36 } && Id().IsMatch(id);
    private static string? String(JsonElement input, string key) =>
        input.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    private static long? Number(JsonElement input, string key) =>
        input.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number) ? number : null;
    private static bool IsNull(JsonElement input, string key) => input.GetProperty(key).ValueKind == JsonValueKind.Null;
    private static bool Fields(JsonElement input, params string[] names) =>
        input.EnumerateObject().Count() == names.Length && names.All(name => input.TryGetProperty(name, out _));

    public static object Error(string code, string? replyTo, bool retryable = false) =>
        new { protocolVersion = ProtocolVersion, type = "error", replyTo, code, retryable };
}

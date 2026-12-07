using DayTrace.Core;
using DayTrace.Storage;

var root = Path.Combine(Path.GetTempPath(), $"daytrace-checks-{Guid.NewGuid():N}");
Directory.CreateDirectory(root);
try
{
    var path = Path.Combine(root, "activity.db");
    var midnight = new DateTimeOffset(2026, 11, 20, 0, 0, 0, TimeSpan.Zero);
    var app = new ActivityContext(ActivityKind.Active, "notepad", "Example");
    var chrome = new ActivityContext(ActivityKind.Active, "chrome", TabTitle: "Reference", Domain: "example.org");
    var idle = new ActivityContext(ActivityKind.Idle);
    var excluded = new ActivityContext(ActivityKind.Excluded);
    using (var store = new ActivityStore(path))
    {
        var recorder = new ActivityRecorder(store);
        recorder.Observe(midnight.AddSeconds(-2), app, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(-1), chrome, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(1), chrome, TimeSpan.FromSeconds(2));
        recorder.Observe(midnight.AddSeconds(3), idle, TimeSpan.FromSeconds(4));
        recorder.Observe(midnight.AddSeconds(4), chrome, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(6), excluded, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(7), excluded, TimeSpan.FromSeconds(1));
        recorder.Pause();
        recorder.Observe(midnight.AddSeconds(15), app, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(17), app, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(25), app, TimeSpan.Zero); // a suspend gap
        recorder.Observe(midnight.AddSeconds(26), app, TimeSpan.Zero);
    }

    using (var reopened = new ActivityStore(path))
    {
        var yesterday = reopened.ReadDay(midnight.UtcDateTime.AddDays(-1), TimeZoneInfo.Utc);
        var today = reopened.ReadDay(midnight.UtcDateTime, TimeZoneInfo.Utc);
        Require(yesterday.Active == TimeSpan.FromSeconds(1) && yesterday.Idle == TimeSpan.FromSeconds(1),
            "Idle reclassifies the tail at last input, including the previous date.");
        Require(today.Active == TimeSpan.FromSeconds(5) && today.Idle == TimeSpan.FromSeconds(4),
            "Totals exclude pause, suspend and protected activity.");
        Require(today.ByApplication.Count == 2 &&
            today.ByApplication.Single(app => app.ProcessName == "chrome").Duration == TimeSpan.FromSeconds(2),
            "Chrome context contributes only one interval to totals.");
        Require(today.TabsFor("Chrome").Single() is { Title: "Reference", Domain: "example.org" } tab &&
            tab.Duration == TimeSpan.FromSeconds(2) && today.TabsFor("notepad").Count == 0,
            "Tab totals use the same local-day boundaries as application totals.");
        Require(today.Intervals.Zip(today.Intervals.Skip(1)).All(pair => pair.First.EndUtc <= pair.Second.StartUtc),
            "Intervals never overlap.");
        Require(today.Intervals.Single(row => row.Context.Kind == ActivityKind.Excluded).Context is
            { ProcessName: "", WindowTitle: "", Domain: null, TabTitle: null },
            "The excluded interval contains no context.");
        var recorder = new ActivityRecorder(reopened, reopened.LatestEnd());
        recorder.Observe(midnight.AddSeconds(2), app, TimeSpan.Zero);
        recorder.Observe(midnight.AddSeconds(3), app, TimeSpan.Zero);
        Require(reopened.ReadDay(midnight.UtcDateTime, TimeZoneInfo.Utc).Active == today.Active,
            "A clock rollback after restart does not overwrite previous history.");
        reopened.ClearHistory();
    }

    using (var cleared = new ActivityStore(path))
        Require(cleared.ReadDay(midnight.UtcDateTime, TimeZoneInfo.Utc).Intervals.Count == 0,
            "Cleared history remains empty after restart.");

    var sameTitleOtherDomain = chrome with { Domain = "example.com" };
    var missingTab = chrome with { Domain = null, TabTitle = null };
    var withoutTitle = chrome with { Domain = "example.net", TabTitle = null };
    var grouped = DaySummary.From([
        new(midnight, midnight.AddSeconds(3), chrome),
        new(midnight.AddSeconds(3), midnight.AddSeconds(8), chrome with { Domain = "EXAMPLE.ORG" }),
        new(midnight.AddSeconds(8), midnight.AddSeconds(14), sameTitleOtherDomain),
        new(midnight.AddSeconds(14), midnight.AddSeconds(16), missingTab),
        new(midnight.AddSeconds(16), midnight.AddSeconds(17), withoutTitle),
        new(midnight.AddSeconds(17), midnight.AddSeconds(27), idle)
    ]).TabsFor("chrome");
    Require(grouped.Count == 4 && grouped[0] == new TabTotal("Reference", "example.org", TimeSpan.FromSeconds(8)) &&
        grouped[1] == new TabTotal("Reference", "example.com", TimeSpan.FromSeconds(6)) &&
        grouped[2] == new TabTotal(null, null, TimeSpan.FromSeconds(2)) &&
        grouped[3] == new TabTotal(null, "example.net", TimeSpan.FromSeconds(1)),
        "Tab times merge repeat visits, separate domains, include unassigned Chrome time and exclude idle.");

    var zone = TimeZoneInfo.FindSystemTimeZoneById(OperatingSystem.IsWindows() ? "Eastern Standard Time" : "America/New_York");
    var autumn = new DateTime(2026, 11, 1);
    Require((ActivityStore.StartOfDay(autumn.AddDays(1), zone) - ActivityStore.StartOfDay(autumn, zone)).TotalHours == 25,
        "Day boundaries account for the autumn time change.");

    var configuration = new RecordingSettings(30, ["notepad"], ["example.org"], true);
    var settingsFile = new UserSettings(Path.Combine(root, "settings.json"));
    settingsFile.Write(configuration);
    var settings = settingsFile.Read();
    Require(settings is { IdleSeconds: 30, Dark: true } && settings.Excludes("NOTEPAD", null) &&
        settings.Excludes("chrome", "docs.example.org") && !settings.Excludes("chrome", "badexample.org"),
        "Settings persist and domain matching respects label boundaries.");
    Console.WriteLine("DayTrace storage, intervals, and settings checks passed.");
}
finally { Directory.Delete(root, recursive: true); }

static void Require(bool condition, string expectation)
{
    if (!condition) throw new InvalidOperationException(expectation);
}

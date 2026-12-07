using System;
using System.Collections.Generic;
using System.Linq;

namespace DayTrace.Core;

public sealed record AppTotal(string ProcessName, TimeSpan Duration);
public sealed record TabTotal(string? Title, string? Domain, TimeSpan Duration);

public sealed record DaySummary(
    IReadOnlyList<ActivityInterval> Intervals,
    IReadOnlyList<AppTotal> ByApplication,
    TimeSpan Active,
    TimeSpan Idle)
{
    public IReadOnlyList<TabTotal> TabsFor(string processName)
    {
        var tabs = Intervals
            .Where(row => row.Context.Kind == ActivityKind.Active &&
                StringComparer.OrdinalIgnoreCase.Equals(row.Context.ProcessName, processName))
            .GroupBy(row => (Title: Metadata(row.Context.TabTitle), Domain: Metadata(row.Context.Domain)?.ToLowerInvariant()))
            .Select(group => new TabTotal(group.Key.Title, group.Key.Domain,
                TimeSpan.FromTicks(group.Sum(row => row.Duration.Ticks))))
            .OrderByDescending(tab => tab.Duration)
            .ThenBy(tab => tab.Domain, StringComparer.Ordinal)
            .ThenBy(tab => tab.Title, StringComparer.Ordinal)
            .ToArray();

        return tabs.Any(tab => tab.Title is not null || tab.Domain is not null) ? tabs : [];
    }

    private static string? Metadata(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static DaySummary From(IReadOnlyList<ActivityInterval> intervals)
    {
        var applications = intervals.Where(row => row.Context.Kind == ActivityKind.Active)
            .GroupBy(row => row.Context.ProcessName, StringComparer.OrdinalIgnoreCase)
            .Select(group => new AppTotal(group.Key, TimeSpan.FromTicks(group.Sum(row => row.Duration.Ticks))))
            .OrderByDescending(row => row.Duration)
            .ThenBy(row => row.ProcessName, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        return new DaySummary(intervals, applications,
            TimeSpan.FromTicks(applications.Sum(app => app.Duration.Ticks)),
            TimeSpan.FromTicks(intervals.Where(row => row.Context.Kind == ActivityKind.Idle)
                .Sum(row => row.Duration.Ticks)));
    }
}

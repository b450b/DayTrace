using System;
using System.Collections.Generic;
using System.Linq;

namespace DayTrace.Core;

public sealed record AppTotal(string ProcessName, TimeSpan Duration);

public sealed record DaySummary(
    IReadOnlyList<ActivityInterval> Intervals,
    IReadOnlyList<AppTotal> ByApplication,
    TimeSpan Active,
    TimeSpan Idle)
{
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

using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using DayTrace.Core;

namespace DayTrace.Desktop.Services;

internal interface IDayTraceService
{
    bool IsDemo { get; }
    bool IsCollecting { get; }

    // Return non-overlapping entries clipped to the selected day in the user's local time zone.
    Task<IReadOnlyList<DayEntry>> GetDayAsync(DateOnly date, CancellationToken cancellationToken);
    void SetCollectionEnabled(bool enabled);
    CollectionSettings GetSettings();
    void SaveSettings(CollectionSettings settings);
}

internal sealed record DayEntry(ActivityInterval Interval, bool IsIdle = false);

internal sealed record CollectionSettings(
    int IdleThresholdMinutes,
    IReadOnlyList<string> ExcludedApps,
    IReadOnlyList<string> ExcludedSites);

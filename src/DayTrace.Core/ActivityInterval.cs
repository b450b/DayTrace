using System;

namespace DayTrace.Core;

public enum ActivityKind { Active, Idle, Excluded }

public sealed record ActivityContext(
    ActivityKind Kind,
    string ProcessName = "",
    string WindowTitle = "",
    string? TabTitle = null,
    string? Domain = null,
    string? SourceKey = null);

public sealed record ActivityInterval(DateTimeOffset StartUtc, DateTimeOffset EndUtc, ActivityContext Context)
{
    public TimeSpan Duration => EndUtc - StartUtc;
}

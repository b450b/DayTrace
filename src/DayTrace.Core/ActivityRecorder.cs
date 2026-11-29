using System;

namespace DayTrace.Core;

public interface IActivityJournal
{
    // Replace a portion of the current recording, splitting intervals at its boundary.
    void ReplaceFrom(DateTimeOffset startUtc, ActivityInterval replacement);
}

public sealed class ActivityRecorder(IActivityJournal journal, DateTimeOffset latestEnd = default)
{
    private static readonly TimeSpan MaxGap = TimeSpan.FromSeconds(3);
    private ActivityContext? previous;
    private DateTimeOffset last;
    private DateTimeOffset segmentStart;
    private DateTimeOffset recordingStart;
    private DateTimeOffset latestEnd = latestEnd;

    public void Observe(DateTimeOffset now, ActivityContext context, TimeSpan idleFor)
    {
        if (now < latestEnd)
        {
            Pause();
            return;
        }

        if (previous is null || now < last || now - last > MaxGap)
        {
            previous = context;
            recordingStart = segmentStart = last = now;
            return;
        }

        // Long stalls and suspend must not accrue activity.
        if (now <= last) return;

        if (context.Kind == ActivityKind.Idle && previous.Kind == ActivityKind.Active)
        {
            var idleStart = now - idleFor;
            if (idleStart > last) Persist(previous, idleStart);
            segmentStart = idleStart < recordingStart ? recordingStart : idleStart;
            Persist(context, now);
        }
        else
        {
            Persist(previous, now);
            if (previous != context) segmentStart = now;
        }

        // Do not backdate idle into a previous pause, idle period or exclusion.
        if (context.Kind != ActivityKind.Active || previous.Kind != ActivityKind.Active)
            recordingStart = now;
        previous = context;
        last = now;
    }

    public void Pause() => previous = null;

    private void Persist(ActivityContext context, DateTimeOffset end)
    {
        if (end.ToUnixTimeMilliseconds() <= segmentStart.ToUnixTimeMilliseconds()) return;
        journal.ReplaceFrom(segmentStart, new ActivityInterval(segmentStart, end, context));
        latestEnd = end;
    }
}

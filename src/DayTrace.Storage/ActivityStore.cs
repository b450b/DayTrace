using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using DayTrace.Core;
using Microsoft.Data.Sqlite;

namespace DayTrace.Storage;

public sealed class ActivityStore : IActivityJournal, IDisposable
{
    private readonly SqliteConnection database;

    public ActivityStore(string path)
    {
        database = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        try
        {
            database.Open();
            using (var mode = database.CreateCommand())
            {
                mode.CommandText = "PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;";
                mode.ExecuteNonQuery();
            }

            using var transaction = database.BeginTransaction();
            using var schema = typeof(ActivityStore).Assembly.GetManifestResourceStream("DayTrace.Storage.schema.sql")
                ?? throw new InvalidOperationException("SQLite schema is missing.");
            using var reader = new StreamReader(schema);
            Execute(transaction, reader.ReadToEnd());
            var columns = new HashSet<string>(StringComparer.Ordinal);
            using (var info = database.CreateCommand())
            {
                info.Transaction = transaction;
                info.CommandText = "PRAGMA table_info(activity_interval)";
                using var rows = info.ExecuteReader();
                while (rows.Read()) columns.Add(rows.GetString(1));
            }

            if (!columns.Contains("domain"))
                Execute(transaction, "ALTER TABLE activity_interval ADD COLUMN domain TEXT;");
            if (!columns.Contains("kind"))
                Execute(transaction, "ALTER TABLE activity_interval ADD COLUMN kind INTEGER NOT NULL DEFAULT 0;");
            transaction.Commit();
        }
        catch
        {
            database.Dispose();
            throw;
        }
    }

    public void ReplaceFrom(DateTimeOffset startUtc, ActivityInterval replacement)
    {
        using var transaction = database.BeginTransaction();
        using var command = database.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            DELETE FROM activity_interval WHERE start_utc_ms >= $start;
            UPDATE activity_interval SET end_utc_ms = $start WHERE end_utc_ms > $start;
            INSERT INTO activity_interval (start_utc_ms, end_utc_ms, kind, process_name, window_title, tab_title, domain)
            VALUES ($start, $end, $kind, $process, $window, $tab, $domain);
            """;
        var context = replacement.Context;
        command.Parameters.AddWithValue("$start", startUtc.ToUnixTimeMilliseconds());
        command.Parameters.AddWithValue("$end", replacement.EndUtc.ToUnixTimeMilliseconds());
        command.Parameters.AddWithValue("$kind", (int)context.Kind);
        command.Parameters.AddWithValue("$process", context.ProcessName);
        command.Parameters.AddWithValue("$window", context.WindowTitle);
        command.Parameters.AddWithValue("$tab", (object?)context.TabTitle ?? DBNull.Value);
        command.Parameters.AddWithValue("$domain", (object?)context.Domain ?? DBNull.Value);
        command.ExecuteNonQuery();
        transaction.Commit();
    }

    public DateTimeOffset LatestEnd()
    {
        using var command = database.CreateCommand();
        command.CommandText = "SELECT MAX(end_utc_ms) FROM activity_interval";
        return command.ExecuteScalar() is long end
            ? DateTimeOffset.FromUnixTimeMilliseconds(end)
            : DateTimeOffset.MinValue;
    }

    public DaySummary ReadDay(DateTime day, TimeZoneInfo timeZone)
    {
        var midnight = DateTime.SpecifyKind(day.Date, DateTimeKind.Unspecified);
        var start = StartOfDay(midnight, timeZone).ToUnixTimeMilliseconds();
        var end = StartOfDay(midnight.AddDays(1), timeZone).ToUnixTimeMilliseconds();
        using var command = database.CreateCommand();
        command.CommandText = """
            SELECT start_utc_ms, end_utc_ms, kind, process_name, window_title, tab_title, domain
            FROM activity_interval WHERE start_utc_ms < $end AND end_utc_ms > $start ORDER BY start_utc_ms;
            """;
        command.Parameters.AddWithValue("$start", start);
        command.Parameters.AddWithValue("$end", end);
        using var reader = command.ExecuteReader();
        var intervals = new List<ActivityInterval>();
        while (reader.Read())
        {
            var context = new ActivityContext((ActivityKind)reader.GetInt32(2), reader.GetString(3), reader.GetString(4),
                reader.IsDBNull(5) ? null : reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6));
            intervals.Add(new ActivityInterval(
                DateTimeOffset.FromUnixTimeMilliseconds(Math.Max(start, reader.GetInt64(0))),
                DateTimeOffset.FromUnixTimeMilliseconds(Math.Min(end, reader.GetInt64(1))), context));
        }

        return DaySummary.From(intervals);
    }

    // Some zones skip midnight or observe it twice. Use the first instant of the local date.
    public static DateTimeOffset StartOfDay(DateTime day, TimeZoneInfo timeZone)
    {
        var local = DateTime.SpecifyKind(day.Date, DateTimeKind.Unspecified);
        while (timeZone.IsInvalidTime(local)) local = local.AddMinutes(1);
        var offset = timeZone.IsAmbiguousTime(local)
            ? System.Linq.Enumerable.Max(timeZone.GetAmbiguousTimeOffsets(local))
            : timeZone.GetUtcOffset(local);
        return new DateTimeOffset(local, offset).ToUniversalTime();
    }

    public void ClearHistory()
    {
        Execute(null, "DELETE FROM activity_interval;");
        Execute(null, "PRAGMA wal_checkpoint(TRUNCATE);");
    }

    private void Execute(SqliteTransaction? transaction, string sql)
    {
        using var command = database.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        command.ExecuteNonQuery();
    }

    public void Dispose() => database.Dispose();
}

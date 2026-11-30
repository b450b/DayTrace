using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using DayTrace.Core;

namespace DayTrace.Desktop.Services;

internal sealed class DemoDayTraceService : IDayTraceService
{
    private readonly DateOnly _today = DateOnly.FromDateTime(DateTime.Today);
    private CollectionSettings _settings = new(5, [], []);

    public bool IsDemo => true;
    public bool IsCollecting { get; private set; }

    public Task<IReadOnlyList<DayEntry>> GetDayAsync(DateOnly date, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        IReadOnlyList<DayEntry> entries = (date.DayNumber - _today.DayNumber) switch
        {
            0 =>
            [
                Entry(date, 9, 0, 42, "Reader", "Билеты по линейной алгебре.pdf"),
                Entry(date, 9, 42, 28, "Chrome", "Лекция по линейной алгебре", "Собственные векторы и значения"),
                Entry(date, 10, 10, 14, "", "", isIdle: true),
                Entry(date, 10, 24, 64, "Visual Studio", "DayTrace — MainWindow.xaml"),
                Entry(date, 11, 28, 18, "Chrome", "Документация WPF", "Привязка данных в WPF"),
                Entry(date, 11, 46, 26, "Reader", "Билеты по линейной алгебре.pdf"),
                Entry(date, 12, 12, 12, "Проводник", "Учебные материалы")
            ],
            -1 =>
            [
                Entry(date, 10, 0, 35, "Visual Studio", "DayTrace — App.xaml"),
                Entry(date, 10, 35, 8, "", "", isIdle: true),
                Entry(date, 10, 43, 20, "Chrome", "Документация WPF", "Разметка XAML")
            ],
            _ => []
        };

        return Task.FromResult(entries);
    }

    public void SetCollectionEnabled(bool enabled) => IsCollecting = enabled;
    public CollectionSettings GetSettings() => _settings;
    public void SaveSettings(CollectionSettings settings) => _settings = settings;

    private static DayEntry Entry(DateOnly date, int hour, int minute, int durationMinutes,
        string process, string window, string? tab = null, bool isIdle = false)
    {
        var start = new DateTimeOffset(date.ToDateTime(new TimeOnly(hour, minute))).ToUniversalTime();
        return new DayEntry(new ActivityInterval(start, start.AddMinutes(durationMinutes), process, window, tab), isIdle);
    }
}

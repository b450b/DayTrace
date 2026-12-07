using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Linq;
using System.Windows;
using DayTrace.Core;

namespace DayTrace.Desktop;

public partial class MainWindow
{
    private readonly ObservableCollection<AppStatisticsRow> appStatistics = [];

    private void RefreshStatistics(DaySummary day)
    {
        var existing = appStatistics.ToDictionary(row => row.Process, StringComparer.OrdinalIgnoreCase);
        for (var index = 0; index < day.ByApplication.Count; index++)
        {
            var application = day.ByApplication[index];
            if (!existing.TryGetValue(application.ProcessName, out var row))
            {
                row = new AppStatisticsRow(application.ProcessName);
                appStatistics.Insert(index, row);
            }
            else
            {
                var previous = appStatistics.IndexOf(row);
                if (previous != index) appStatistics.Move(previous, index);
            }

            var tabs = row.CanExpand ? day.TabsFor(application.ProcessName) : [];
            var totals = new StatisticsTotals(
                FormatDuration(application.Duration),
                (application.Duration / day.Active).ToString("P0", Russian),
                tabs.Select(tab => new TabStatRow(
                    tab.Title ?? (tab.Domain is null ? "Без данных о вкладке" : "Без заголовка"),
                    tab.Domain ?? "", FormatDuration(tab.Duration))).ToArray());
            row.Update(totals);
        }

        while (appStatistics.Count > day.ByApplication.Count)
            appStatistics.RemoveAt(appStatistics.Count - 1);
        EmptyStats.Visibility = appStatistics.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    public sealed class AppStatisticsRow(string process) : INotifyPropertyChanged
    {
        public string Process { get; } = process;
        public bool CanExpand => Process.Equals("chrome", StringComparison.OrdinalIgnoreCase);
        public string App => CanExpand ? "Google Chrome" : Process;
        public bool IsExpanded { get; set; }
        public StatisticsTotals Totals { get; private set; } = new("", "", []);

        public event PropertyChangedEventHandler? PropertyChanged;

        internal void Update(StatisticsTotals value)
        {
            if (Totals.Duration == value.Duration && Totals.Share == value.Share && Totals.Tabs.SequenceEqual(value.Tabs))
                return;
            Totals = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Totals)));
        }
    }

    public sealed record StatisticsTotals(string Duration, string Share, IReadOnlyList<TabStatRow> Tabs);
    public sealed record TabStatRow(string Title, string Domain, string Duration);
}

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Input;
using DayTrace.Desktop.Services;

namespace DayTrace.Desktop.ViewModels;

internal sealed class MainViewModel : INotifyPropertyChanged
{
    private static readonly CultureInfo Russian = CultureInfo.GetCultureInfo("ru-RU");
    private readonly IDayTraceService _service;
    private DateTime? _selectedDate = DateTime.Today;
    private CancellationTokenSource? _dayRequest;
    private bool _isLoading;
    private string? _dayError;
    private string? _collectionError;
    private string? _settingsError;
    private string? _settingsNotice;
    private string _idleThreshold = "";
    private string _excludedApps = "";
    private string _excludedSites = "";
    private string? _selectedAppFilter;

    public MainViewModel(IDayTraceService service)
    {
        _service = service;
        TodayCommand = new Command(() => SelectedDate = DateTime.Today);
        PreviousDayCommand = new Command(() => MoveDate(-1), () => SelectedDate > DateTime.MinValue.Date);
        NextDayCommand = new Command(() => MoveDate(1), () => SelectedDate < DateTime.MaxValue.Date);
        RefreshCommand = new Command(async () => await LoadDayAsync());
        ToggleCollectionCommand = new Command(ToggleCollection);
        SaveSettingsCommand = new Command(SaveSettings);
        LoadSettingsCommand = new Command(LoadSettings);
        LoadSettings();
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    public ICommand TodayCommand { get; }
    public ICommand PreviousDayCommand { get; }
    public ICommand NextDayCommand { get; }
    public ICommand RefreshCommand { get; }
    public ICommand ToggleCollectionCommand { get; }
    public ICommand SaveSettingsCommand { get; }
    public ICommand LoadSettingsCommand { get; }
    public bool IsDemo => _service.IsDemo;
    public bool IsCollecting => _service.IsCollecting;
    public string CollectionStatus => IsCollecting ? "Сбор включён" : "Сбор на паузе";
    public string CollectionAction => IsCollecting ? "Приостановить" : "Включить сбор";

    public DateTime? SelectedDate
    {
        get => _selectedDate;
        set
        {
            if (_selectedDate == value)
                return;

            _selectedDate = value;
            Notify();
            Notify(nameof(DateHeading));
            CommandManager.InvalidateRequerySuggested();
            _ = LoadDayAsync();
        }
    }

    public string DateHeading => SelectedDate?.ToString("d MMMM yyyy, dddd", Russian) ?? "Дата не выбрана";
    public IReadOnlyList<HistoryRow> History { get; private set; } = [];
    public IReadOnlyList<string> AppFilters { get; private set; } = [];
    public IReadOnlyList<TimelineSegment> Timeline { get; private set; } = [];
    public string? TimelineStart { get; private set; }
    public string? TimelineEnd { get; private set; }
    public IReadOnlyList<AppTimeRow> AppTimes { get; private set; } = [];
    public string ActiveTime { get; private set; } = "—";
    public string IdleTime { get; private set; } = "—";
    public int AppCount => AppTimes.Count;
    public bool HasEntries => History.Count > 0;
    public bool HasAppTimes => AppTimes.Count > 0;
    public string DayMessage => _dayError ?? (_isLoading
        ? "Загрузка истории…"
        : SelectedDate is null ? "Выберите дату." : "За выбранный день записей пока нет.");
    public bool HasDayError => _dayError is not null;
    public bool ShowDayMessage => !HasEntries && !HasDayError;
    public IReadOnlyList<HistoryRow> Journal => SelectedAppFilter is null or AllApps
        ? History : History.Where(row => StringComparer.OrdinalIgnoreCase.Equals(row.App, SelectedAppFilter)).ToArray();

    private const string AllApps = "Все записи";

    public string? SelectedAppFilter
    {
        get => _selectedAppFilter;
        set
        {
            Set(ref _selectedAppFilter, value);
            Notify(nameof(Journal));
        }
    }

    public string? CollectionError { get => _collectionError; private set => Set(ref _collectionError, value); }
    public string? SettingsError { get => _settingsError; private set => Set(ref _settingsError, value); }
    public string? SettingsNotice { get => _settingsNotice; private set => Set(ref _settingsNotice, value); }
    public string IdleThreshold { get => _idleThreshold; set => EditSetting(ref _idleThreshold, value); }
    public string ExcludedApps { get => _excludedApps; set => EditSetting(ref _excludedApps, value); }
    public string ExcludedSites { get => _excludedSites; set => EditSetting(ref _excludedSites, value); }

    public async Task LoadDayAsync()
    {
        _dayRequest?.Cancel();
        using var request = new CancellationTokenSource();
        _dayRequest = request;
        _dayError = null;
        _isLoading = SelectedDate.HasValue;
        UpdateDay([]);

        try
        {
            if (SelectedDate is DateTime date)
            {
                var entries = await _service.GetDayAsync(DateOnly.FromDateTime(date), request.Token);
                if (!request.IsCancellationRequested)
                    UpdateDay(entries);
            }
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested)
        {
        }
        catch (Exception error)
        {
            Trace.TraceError(error.ToString());
            if (!request.IsCancellationRequested)
                _dayError = "Не удалось загрузить историю за выбранный день.";
        }
        finally
        {
            if (_dayRequest == request)
            {
                _dayRequest = null;
                _isLoading = false;
                NotifyDayMessage();
            }
        }
    }

    private void UpdateDay(IReadOnlyList<DayEntry> entries)
    {
        var ordered = entries.OrderBy(entry => entry.Interval.StartUtc).ToArray();
        var active = ordered.Where(entry => !entry.IsIdle).ToArray();
        var activeTicks = active.Sum(entry => Duration(entry).Ticks);
        var idleTicks = ordered.Where(entry => entry.IsIdle).Sum(entry => Duration(entry).Ticks);
        var appColors = active.Select(entry => entry.Interval.ProcessName)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Select((app, index) => (App: app, Color: ActivityColors[index % ActivityColors.Length]))
            .ToDictionary(item => item.App, item => item.Color, StringComparer.OrdinalIgnoreCase);

        History = ordered.Select(entry =>
        {
            var interval = entry.Interval;
            var context = string.IsNullOrWhiteSpace(interval.TabTitle) ? interval.WindowTitle : interval.TabTitle;
            return new HistoryRow(
                $"{interval.StartUtc.ToLocalTime():HH:mm}–{interval.EndUtc.ToLocalTime():HH:mm}",
                entry.IsIdle ? "Бездействие" : interval.ProcessName,
                entry.IsIdle ? "—" : context,
                FormatDuration(Duration(entry)));
        }).ToArray();

        AppTimes = active.GroupBy(entry => entry.Interval.ProcessName, StringComparer.OrdinalIgnoreCase)
            .Select(group => (Name: group.Key, Ticks: group.Sum(entry => Duration(entry).Ticks)))
            .OrderByDescending(group => group.Ticks)
            .ThenBy(group => group.Name, StringComparer.OrdinalIgnoreCase)
            .Select(group => new AppTimeRow(
                group.Name, FormatDuration(TimeSpan.FromTicks(group.Ticks)),
                activeTicks > 0 ? 100.0 * group.Ticks / activeTicks : 0, appColors[group.Name]))
            .ToArray();

        UpdateTimeline(ordered, appColors);
        AppFilters = [AllApps, .. History.Select(row => row.App)
            .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(app => app, RussianComparer)];
        ActiveTime = HasEntries ? FormatDuration(TimeSpan.FromTicks(activeTicks)) : "—";
        IdleTime = HasEntries ? FormatDuration(TimeSpan.FromTicks(idleTicks)) : "—";
        Notify(nameof(History));
        Notify(nameof(AppFilters));
        SelectedAppFilter = AllApps;
        Notify(nameof(AppTimes));
        Notify(nameof(ActiveTime));
        Notify(nameof(IdleTime));
        Notify(nameof(AppCount));
        Notify(nameof(HasEntries));
        Notify(nameof(HasAppTimes));
        NotifyDayMessage();
    }

    private static readonly StringComparer RussianComparer = StringComparer.Create(Russian, ignoreCase: true);
    private static readonly string[] ActivityColors = ["#357966", "#5987AA", "#856CA0", "#B97C47", "#AA6474"];

    private void UpdateTimeline(IReadOnlyList<DayEntry> entries, IReadOnlyDictionary<string, string> appColors)
    {
        Timeline = [];
        TimelineStart = null;
        TimelineEnd = null;
        if (entries.Count > 0)
        {
            var start = entries[0].Interval.StartUtc;
            var end = entries.Max(entry => entry.Interval.EndUtc);
            var span = (end - start).TotalSeconds;
            if (span > 0)
            {
                Timeline = entries.Select((entry, index) => new TimelineSegment(
                    (entry.Interval.StartUtc - start).TotalSeconds / span,
                    Duration(entry).TotalSeconds / span,
                    entry.IsIdle ? "#87988D" : appColors[entry.Interval.ProcessName],
                    $"{History[index].Period} · {History[index].App}")).ToArray();
                TimelineStart = start.ToLocalTime().ToString("HH:mm", Russian);
                TimelineEnd = end.ToLocalTime().ToString("HH:mm", Russian);
            }
        }
        Notify(nameof(Timeline));
        Notify(nameof(TimelineStart));
        Notify(nameof(TimelineEnd));
    }

    private void MoveDate(int offset)
    {
        if (SelectedDate is DateTime date)
            SelectedDate = date.AddDays(offset);
    }

    private void NotifyDayMessage()
    {
        Notify(nameof(DayMessage));
        Notify(nameof(HasDayError));
        Notify(nameof(ShowDayMessage));
    }

    private async void ToggleCollection()
    {
        CollectionError = null;
        try
        {
            _service.SetCollectionEnabled(!IsCollecting);
        }
        catch (Exception error)
        {
            Trace.TraceError(error.ToString());
            CollectionError = "Не удалось изменить состояние сбора. Попробуйте ещё раз.";
        }

        Notify(nameof(IsCollecting));
        Notify(nameof(CollectionStatus));
        Notify(nameof(CollectionAction));
        if (CollectionError is null)
            await LoadDayAsync();
    }

    private void LoadSettings()
    {
        SettingsError = null;
        SettingsNotice = null;
        try
        {
            var settings = _service.GetSettings();
            IdleThreshold = settings.IdleThresholdMinutes.ToString(Russian);
            ExcludedApps = string.Join(Environment.NewLine, settings.ExcludedApps);
            ExcludedSites = string.Join(Environment.NewLine, settings.ExcludedSites);
        }
        catch (Exception error)
        {
            Trace.TraceError(error.ToString());
            SettingsError = "Не удалось загрузить настройки.";
        }
    }

    private void SaveSettings()
    {
        SettingsError = null;
        SettingsNotice = null;
        if (!int.TryParse(IdleThreshold, NumberStyles.Integer, Russian, out var minutes) || minutes is < 1 or > 60)
        {
            SettingsError = "Введите целое число от 1 до 60 минут.";
            return;
        }

        try
        {
            _service.SaveSettings(new CollectionSettings(minutes, ParseList(ExcludedApps), ParseList(ExcludedSites)));
            SettingsNotice = IsDemo ? "Настройки сохранены до закрытия приложения." : "Настройки сохранены.";
        }
        catch (Exception error)
        {
            Trace.TraceError(error.ToString());
            SettingsError = "Не удалось сохранить настройки. Попробуйте ещё раз.";
        }
    }

    private static string[] ParseList(string text) => text
        .Split(['\r', '\n', ',', ';'], StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();

    private static TimeSpan Duration(DayEntry entry) => entry.Interval.EndUtc - entry.Interval.StartUtc;

    private static string FormatDuration(TimeSpan duration)
    {
        if (duration.TotalMinutes < 1)
            return $"{(int)duration.TotalSeconds} с";
        if (duration.TotalHours < 1)
            return $"{duration.Minutes} мин";
        return $"{(int)duration.TotalHours} ч {duration.Minutes:00} мин";
    }

    private void EditSetting(ref string field, string value, [CallerMemberName] string? property = null)
    {
        SettingsNotice = null;
        Set(ref field, value, property);
    }

    private void Set<T>(ref T field, T value, [CallerMemberName] string? property = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
            return;

        field = value;
        Notify(property);
    }

    private void Notify([CallerMemberName] string? property = null) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(property));

    private sealed class Command(Action execute, Func<bool>? canExecute = null) : ICommand
    {
        public event EventHandler? CanExecuteChanged
        {
            add => CommandManager.RequerySuggested += value;
            remove => CommandManager.RequerySuggested -= value;
        }
        public bool CanExecute(object? parameter) => canExecute?.Invoke() ?? true;
        public void Execute(object? parameter) => execute();
    }
}

internal sealed record HistoryRow(string Period, string App, string Context, string Duration);
internal sealed record AppTimeRow(string Name, string Duration, double Percent, string Color);
internal sealed record TimelineSegment(double Offset, double Length, string Color, string Label);

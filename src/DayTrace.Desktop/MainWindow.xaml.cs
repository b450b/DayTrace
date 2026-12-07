using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using DayTrace.Core;
using DayTrace.Storage;
using DayTrace.Windows;
using Microsoft.Data.Sqlite;

namespace DayTrace.Desktop;

public partial class MainWindow : Window
{
    private static readonly CultureInfo Russian = CultureInfo.GetCultureInfo("ru-RU");
    private static readonly Brush[] TimelineColors = new[] { "#36957B", "#547CA5", "#BC8B55", "#826CA8", "#687D72" }
        .Select(color => (Brush)new SolidColorBrush((Color)ColorConverter.ConvertFromString(color))).ToArray();
    private readonly DispatcherTimer clock = new() { Interval = TimeSpan.FromMilliseconds(500) };
    private FileStream? instanceLock;
    private string? userDirectory;
    private UserSettings? settingsFile;
    private ActivityStore? store;
    private ActivityRecorder? recorder;
    private BrowserListener? browser;
    private RecordingSettings settings = RecordingSettings.Default;
    private bool recording;
    private bool sessionLocked;
    private bool suspended;
    private bool ready;
    private HwndSource? source;
    private long nextRefresh;
    private DaySummary? summary;
    private bool updatingStatRows;

    public MainWindow()
    {
        InitializeComponent();
        HistoryDate.DisplayDateStart = new DateTime(2000, 1, 1);
        HistoryDate.DisplayDateEnd = DateTime.Today;
        HistoryDate.SelectedDate = DateTime.Today;
        HistoryDate.DisplayDate = DateTime.Today;
        Navigate(0);
        clock.Tick += Tick;
        Loaded += InitializeServices;
        SourceInitialized += RegisterSessionEvents;
    }

    private void InitializeServices(object sender, RoutedEventArgs e)
    {
        Loaded -= InitializeServices;
        try
        {
            var folder = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var path = Environment.GetEnvironmentVariable("DAYTRACE_DATA_DIR") ?? System.IO.Path.Combine(folder, "DayTrace");
            userDirectory = System.IO.Path.GetFullPath(path);
            Directory.CreateDirectory(userDirectory);
            try { instanceLock = File.Open(System.IO.Path.Combine(path, "instance.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
            catch (IOException)
            {
                MessageBox.Show(this, "Не удалось открыть данные. Если DayTrace уже запущен, откройте его через значок рядом с часами.", "DayTrace");
                Close();
                return;
            }
            store = new ActivityStore(System.IO.Path.Combine(path, "daytrace.db"));
            recorder = new ActivityRecorder(store, store.LatestEnd());
            settingsFile = new UserSettings(System.IO.Path.Combine(path, "settings.json"));
            try { settings = settingsFile.Read(); }
            catch (Exception error) when (error is IOException or JsonException or InvalidDataException)
            {
                ShowNotice("Настройки повреждены. Используются значения по умолчанию.");
            }
            ApplyTheme();
            IdleInput.Text = settings.IdleSeconds.ToString(CultureInfo.InvariantCulture);
            AppExclusions.Text = string.Join(", ", settings.ExcludedApps);
            DomainExclusions.Text = string.Join(", ", settings.ExcludedDomains);
            DarkTheme.IsChecked = settings.Dark;
            RestoreChrome();
            browser = new BrowserListener();
            InitializeTray();
            ready = true;
            clock.Start();
            UpdateStatus();
            RefreshDay();
        }
        catch (Exception error) when (error is IOException or SqliteException or UnauthorizedAccessException)
        {
            ShowNotice("Не удалось открыть локальное хранилище. Проверьте доступ к папке данных DayTrace.");
            TrackingButton.IsEnabled = false;
        }
    }

    private void RegisterSessionEvents(object? sender, EventArgs e)
    {
        source = (HwndSource?)PresentationSource.FromVisual(this);
        if (source is null) return;
        source.AddHook(SessionHook);
        _ = WTSRegisterSessionNotification(source.Handle, 0);
    }

    private IntPtr SessionHook(IntPtr window, int message, IntPtr command, IntPtr data, ref bool handled)
    {
        const int sessionChange = 0x02B1, powerChange = 0x0218;
        const int lockSession = 7, unlockSession = 8, suspend = 4, automaticResume = 18, resume = 7;
        if (message == sessionChange && command.ToInt64() is lockSession or unlockSession)
        {
            sessionLocked = command.ToInt64() == lockSession;
            recorder?.Pause();
            browser?.ForgetContext();
        }
        if (message == powerChange && command.ToInt64() is suspend or automaticResume or resume)
        {
            suspended = command.ToInt64() == suspend;
            recorder?.Pause();
            browser?.ForgetContext();
        }
        return IntPtr.Zero;
    }

    private void Tick(object? sender, EventArgs e)
    {
        try
        {
            if (recording && !sessionLocked && !suspended) Observe(DateTimeOffset.UtcNow);
            UpdateStatus();
            var milliseconds = Environment.TickCount64;
            if (milliseconds >= nextRefresh)
            {
                nextRefresh = milliseconds + 2000;
                if (HistoryDate.DisplayDateEnd != DateTime.Today) HistoryDate.DisplayDateEnd = DateTime.Today;
                if (IsVisible && SettingsPage.Visibility != Visibility.Visible) RefreshDay();
            }
        }
        catch (Exception error) when (error is SqliteException or IOException)
        {
            recording = false;
            recorder?.Pause();
            clock.Stop();
            UpdateStatus();
            ShowNotice("Не удалось записать или прочитать историю. Проверьте доступ к папке данных.");
        }
    }

    private void Observe(DateTimeOffset now)
    {
        var foreground = WindowsActivity.ReadForeground();
        var idle = WindowsActivity.ReadIdleTime();
        if (foreground is null || idle is null)
        {
            recorder!.Pause();
            return;
        }

        var name = foreground.ProcessName;
        var isChrome = name.Equals("chrome", StringComparison.OrdinalIgnoreCase);
        var tab = isChrome ? browser?.ForWindow(foreground.Window) : null;
        var domain = tab?.Domain?.TrimEnd('.');
        ActivityContext context;
        if (idle.Value.TotalSeconds >= settings.IdleSeconds)
            context = new ActivityContext(ActivityKind.Idle);
        else if (settings.Excludes(name, domain) || (isChrome && domain is null && settings.ExcludedDomains.Length != 0))
            context = new ActivityContext(ActivityKind.Excluded);
        else
            context = new ActivityContext(ActivityKind.Active, name, foreground.Title, tab?.Title, domain,
                tab?.TabId is long id ? $"{tab.WindowId}:{id}" : null);

        recorder!.Observe(now, context, idle.Value);
    }

    private void ToggleRecording(object sender, RoutedEventArgs e)
    {
        if (!ready) return;
        recording = !recording;
        recorder!.Pause();
        if (!clock.IsEnabled) clock.Start();
        if (recording)
        {
            ShowNotice(null);
            SelectToday(sender, e);
        }
        Tick(null, EventArgs.Empty);
    }

    private void UpdateStatus()
    {
        TrackingState.Text = recording
            ? sessionLocked || suspended ? "Запись приостановлена" : "Запись включена"
            : "Запись выключена";
        TrackingButton.Content = recording ? "Пауза" : "Начать сбор";
        ChromeState.Text = browser?.Connected == true ? "Chrome подключён" : "Chrome не подключён";
        UpdateTrayStatus();
    }

    private void ShowPage(object sender, RoutedEventArgs e) =>
        Navigate(int.Parse((string)((Button)sender).Tag, CultureInfo.InvariantCulture));

    private void Navigate(int index)
    {
        HistoryPage.Visibility = index == 0 ? Visibility.Visible : Visibility.Collapsed;
        SummaryPage.Visibility = index == 1 ? Visibility.Visible : Visibility.Collapsed;
        SettingsPage.Visibility = index == 2 ? Visibility.Visible : Visibility.Collapsed;
        DateControls.Visibility = index == 2 ? Visibility.Collapsed : Visibility.Visible;
        PageTitle.Text = index switch { 1 => "Статистика", 2 => "Настройки", _ => "История дня" };
        PageHint.Text = index switch { 1 => "Сводка за выбранный день", 2 => "Сбор и хранение активности", _ => "Активность приложений и вкладок" };
        var nav = new[] { HistoryNav, SummaryNav, SettingsNav };
        for (int i = 0; i < nav.Length; i++)
            nav[i].SetResourceReference(BackgroundProperty, i == index ? "Tint" : "Sidebar");
        if (index != 2) RefreshSafely();
    }

    private void SelectToday(object sender, RoutedEventArgs e)
    {
        HistoryDate.DisplayDateEnd = DateTime.Today;
        HistoryDate.SelectedDate = DateTime.Today;
        HistoryDate.DisplayDate = DateTime.Today;
    }

    private void ChangeDate(object? sender, SelectionChangedEventArgs e) => RefreshSafely();

    private void RefreshSafely()
    {
        if (!ready) return;
        try { RefreshDay(); }
        catch (SqliteException) { ShowNotice("Не удалось загрузить выбранный день."); }
    }

    private void RefreshDay()
    {
        if (HistoryDate.SelectedDate is not DateTime selected) return;
        summary = store!.ReadDay(selected, TimeZoneInfo.Local);
        ActiveTotal.Text = FormatDuration(summary.Active);
        IdleTotal.Text = FormatDuration(summary.Idle);
        AppCount.Text = summary.ByApplication.Count.ToString(CultureInfo.InvariantCulture);
        EmptyHistory.Text = selected.Date == DateTime.Today && !recording
            ? "За этот день записей пока нет. Нажмите «Начать сбор»."
            : "За этот день записей пока нет.";
        EmptyHistory.Visibility = summary.Intervals.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        EmptyStats.Visibility = summary.ByApplication.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        var zone = TimeZoneInfo.Local;
        HistoryRows.ItemsSource = summary.Intervals.Reverse().Select(row => new HistoryRow(
            $"{Local(row.StartUtc, zone):HH:mm:ss}–{Local(row.EndUtc, zone):HH:mm:ss}",
            row.Context.Kind switch { ActivityKind.Idle => "Бездействие", ActivityKind.Excluded => "Исключено", _ => row.Context.ProcessName },
            string.Join(" · ", new[] { row.Context.TabTitle ?? row.Context.WindowTitle, row.Context.Domain }
                .Where(value => !string.IsNullOrWhiteSpace(value))),
            FormatDuration(row.Duration))).ToArray();
        RefreshStatistics(summary);
        RenderTimeline();
    }

    private void RefreshStatistics(DaySummary day)
    {
        var selected = StatRows.SelectedValue as string;
        var rows = day.ByApplication.Select(row => new StatRow(row.ProcessName,
            FormatDuration(row.Duration), (row.Duration / day.Active).ToString("P0", Russian))).ToArray();
        updatingStatRows = true;
        try
        {
            StatRows.ItemsSource = rows;
            StatRows.SelectedValue = rows.FirstOrDefault(row => StringComparer.OrdinalIgnoreCase.Equals(row.App, selected))?.App
                ?? day.Intervals.FirstOrDefault(row => row.Context.Kind == ActivityKind.Active &&
                    (row.Context.TabTitle is not null || row.Context.Domain is not null))?.Context.ProcessName
                ?? rows.FirstOrDefault()?.App;
        }
        finally { updatingStatRows = false; }
        RefreshTabStatistics();
    }

    private void ChangeTabApplication(object sender, SelectionChangedEventArgs e)
    {
        if (!updatingStatRows) RefreshTabStatistics();
    }

    private void RefreshTabStatistics()
    {
        var selected = StatRows.SelectedValue as string;
        var tabs = selected is not null ? summary?.TabsFor(selected) ?? [] : [];
        TabStatsHeading.Text = selected is null ? "Время по вкладкам" : $"Время по вкладкам · {selected}";
        EmptyTabStats.Text = selected is null
            ? "Выберите приложение в списке выше."
            : "За этот день для выбранного приложения нет данных о вкладках.";
        EmptyTabStats.Visibility = tabs.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        TabRows.Visibility = tabs.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        TabRows.ItemsSource = tabs.Select(tab => new TabStatRow(
            tab.Title ?? (tab.Domain is null ? "Без данных о вкладке" : "Без заголовка"),
            tab.Domain ?? "—", FormatDuration(tab.Duration))).ToArray();
    }

    private void ResizeTimeline(object sender, SizeChangedEventArgs e) => RenderTimeline();

    private void RenderTimeline()
    {
        if (Timeline is null || summary is null || HistoryDate.SelectedDate is not DateTime day) return;
        var zone = TimeZoneInfo.Local;
        var start = ActivityStore.StartOfDay(day, zone);
        var end = ActivityStore.StartOfDay(day.AddDays(1), zone);
        var seconds = (end - start).TotalSeconds;
        if (seconds <= 0) return;
        var ticks = new[] { TimelineStart, TimelineQuarter, TimelineMid, TimelineThreeQuarters };
        for (var i = 0; i < ticks.Length; i++)
            ticks[i].Text = Local(start.AddSeconds(seconds * i / 4), zone).ToString("HH:mm", Russian);
        Timeline.Children.Clear();
        foreach (var row in summary.Intervals)
        {
            var width = Timeline.ActualWidth * row.Duration.TotalSeconds / seconds;
            var left = Timeline.ActualWidth * (row.StartUtc - start).TotalSeconds / seconds;
            var color = row.Context.Kind == ActivityKind.Active
                ? TimelineColors[(int)((uint)StringComparer.OrdinalIgnoreCase.GetHashCode(row.Context.ProcessName) % (uint)TimelineColors.Length)]
                : (Brush)FindResource("Muted");
            var block = new Rectangle { Fill = color, Width = Math.Max(1, width), Height = Timeline.Height,
                Opacity = row.Context.Kind == ActivityKind.Excluded ? 0.25 : 1.0,
                ToolTip = $"{Local(row.StartUtc, zone):HH:mm:ss}  {FormatDuration(row.Duration)}" };
            Canvas.SetLeft(block, Math.Max(0, left));
            Timeline.Children.Add(block);
        }
    }

    private void SaveSettings(object sender, RoutedEventArgs e)
    {
        if (!ready) return;
        if (!int.TryParse(IdleInput.Text, out var limit) || limit is < 15 or > 3600)
        {
            ShowNotice("Введите порог бездействия от 15 до 3600 секунд.");
            return;
        }

        var apps = Split(AppExclusions.Text).Select(RecordingSettings.NormalizeProcess).Where(value => value.Length > 0).ToArray();
        var domains = Split(DomainExclusions.Text).Select(value => value.TrimEnd('.')).ToArray();
        if (domains.Any(value => !RecordingSettings.IsDomain(value)))
        {
            ShowNotice("Укажите домены без протокола и пути, например example.org.");
            return;
        }

        var saved = new RecordingSettings(limit, apps, domains, DarkTheme.IsChecked == true);
        try
        {
            settingsFile!.Write(saved);
            settings = saved;
            recorder!.Pause();
            ApplyTheme();
            ShowNotice("Настройки сохранены.");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            ShowNotice("Не удалось сохранить настройки.");
        }
    }

    private void ClearHistory(object sender, RoutedEventArgs e)
    {
        if (!ready || MessageBox.Show(this, "Удалить все локальные записи активности?", "Очистить историю",
            MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;

        try
        {
            recorder!.Pause();
            store!.ClearHistory();
            recorder = new ActivityRecorder(store);
            RefreshDay();
            ShowNotice("История очищена.");
        }
        catch (SqliteException) { ShowNotice("Не удалось очистить историю."); }
    }

    private void ApplyTheme()
    {
        string[] names = ["Paper", "Surface", "Sidebar", "Ink", "Muted", "Line", "Accent", "Tint"];
        string[] colors = settings.Dark
            ? ["#111C19", "#1A2823", "#15221D", "#ECF2EE", "#ABC0B8", "#344840", "#91DBBF", "#233E34"]
            : ["#F5F7F3", "#FFFFFF", "#FAFBF8", "#182725", "#566863", "#E1E7E2", "#185B49", "#E4EFE7"];
        for (int i = 0; i < names.Length; i++)
            Resources[names[i]] = new SolidColorBrush((Color)ColorConverter.ConvertFromString(colors[i]));
    }

    private void ShowNotice(string? notice)
    {
        Notice.Text = notice ?? "";
        Notice.Visibility = notice is null ? Visibility.Collapsed : Visibility.Visible;
    }

    protected override void OnClosed(EventArgs e)
    {
        clock.Stop();
        DisposeTray();
        if (source is not null)
        {
            if (source.Handle != IntPtr.Zero) _ = WTSUnRegisterSessionNotification(source.Handle);
            source.RemoveHook(SessionHook);
        }
        browser?.Dispose();
        store?.Dispose();
        instanceLock?.Dispose();
        base.OnClosed(e);
    }

    private static DateTimeOffset Local(DateTimeOffset utc, TimeZoneInfo zone) => TimeZoneInfo.ConvertTime(utc, zone);
    private static string[] Split(string text) => text.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
        .Select(value => value.ToLowerInvariant()).Distinct().ToArray();
    private static string FormatDuration(TimeSpan duration) => duration.TotalHours >= 1
        ? $"{(int)duration.TotalHours} ч {duration.Minutes} мин"
        : duration.TotalMinutes >= 1 ? $"{duration.Minutes} мин {duration.Seconds} с" : $"{duration.Seconds} с";

    public sealed record HistoryRow(string Time, string App, string Detail, string Duration);
    public sealed record StatRow(string App, string Duration, string Share);
    public sealed record TabStatRow(string Title, string Domain, string Duration);

    [DllImport("wtsapi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool WTSRegisterSessionNotification(IntPtr window, uint flags);
    [DllImport("wtsapi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool WTSUnRegisterSessionNotification(IntPtr window);
}

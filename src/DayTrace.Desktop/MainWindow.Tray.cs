using System;
using System.ComponentModel;
using System.Windows;
using Forms = System.Windows.Forms;
using Icon = System.Drawing.Icon;

namespace DayTrace.Desktop;

public partial class MainWindow
{
    private Forms.NotifyIcon? trayIcon;
    private Icon? trayImage;
    private Forms.ContextMenuStrip? trayMenu;
    private bool exitRequested;
    private bool showedTrayHint;

    private void InitializeTray()
    {
        using var image = Application.GetResourceStream(new Uri("/DayTrace;component/Assets/DayTrace.ico", UriKind.Relative)).Stream;
        trayImage = new Icon(image, Forms.SystemInformation.SmallIconSize);
        trayMenu = new Forms.ContextMenuStrip();
        trayMenu.Items.Add("Открыть DayTrace", null, (_, _) => RestoreFromTray());
        trayMenu.Items.Add("Выход", null, (_, _) =>
        {
            exitRequested = true;
            Close();
        });
        trayIcon = new Forms.NotifyIcon { Icon = trayImage, ContextMenuStrip = trayMenu, Text = "DayTrace" };
        trayIcon.DoubleClick += (_, _) => RestoreFromTray();
        trayIcon.Visible = true;
        Application.Current.SessionEnding += AllowSessionExit;
    }

    private void RestoreFromTray()
    {
        if (!IsVisible) Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
        RefreshSafely();
    }

    private void AllowSessionExit(object sender, SessionEndingCancelEventArgs e) => exitRequested = true;

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (e.Cancel || exitRequested || trayIcon is null) return;

        e.Cancel = true;
        Hide();
        if (showedTrayHint) return;
        showedTrayHint = true;
        trayIcon.ShowBalloonTip(3000, "DayTrace", "Приложение свёрнуто. Чтобы открыть его или выйти, используйте значок рядом с часами.",
            Forms.ToolTipIcon.Info);
    }

    private void UpdateTrayStatus()
    {
        if (trayIcon is null) return;
        var text = $"DayTrace · {TrackingState.Text}";
        if (trayIcon.Text != text) trayIcon.Text = text;
    }

    private void DisposeTray()
    {
        Application.Current.SessionEnding -= AllowSessionExit;
        if (trayIcon is not null)
        {
            trayIcon.Visible = false;
            trayIcon.Dispose();
        }
        trayMenu?.Dispose();
        trayImage?.Dispose();
    }
}

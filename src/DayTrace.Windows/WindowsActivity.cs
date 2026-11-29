using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace DayTrace.Windows;

public sealed record ForegroundApp(IntPtr Window, string ProcessName, string Title);

public static class WindowsActivity
{
    public static ForegroundApp? ReadForeground(bool includeTitle = true)
    {
        // A locked workstation can have no foreground window on the input desktop.
        var window = GetForegroundWindow();
        if (window == IntPtr.Zero) return null;
        GetWindowThreadProcessId(window, out var processId);
        if (processId == 0) return null;
        try
        {
            using var process = Process.GetProcessById((int)processId);
            var name = process.ProcessName;
            if (name.Equals("LockApp", StringComparison.OrdinalIgnoreCase) ||
                name.Equals("LogonUI", StringComparison.OrdinalIgnoreCase))
                return null;

            var title = new StringBuilder(513);
            // Use the extension for Chrome titles to avoid recording private or restricted tabs.
            if (includeTitle && !name.Equals("chrome", StringComparison.OrdinalIgnoreCase))
                GetWindowTextW(window, title, title.Capacity);
            if (window != GetForegroundWindow()) return null;
            return new ForegroundApp(window, name, title.ToString());
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return null;
        }
    }

    public static TimeSpan? ReadIdleTime()
    {
        var input = new LastInput { Size = (uint)Marshal.SizeOf<LastInput>() };
        if (!GetLastInputInfo(ref input)) return null;
        var milliseconds = unchecked((uint)Environment.TickCount - input.Time);
        // GetLastInputInfo may briefly report a timestamp ahead of the system tick.
        if (milliseconds > int.MaxValue) return TimeSpan.Zero;
        return TimeSpan.FromMilliseconds(milliseconds);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LastInput { public uint Size; public uint Time; }

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int GetWindowTextW(IntPtr window, StringBuilder text, int maxLength);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetLastInputInfo(ref LastInput info);
}

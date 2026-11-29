using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using DayTrace.Core;
using DayTrace.Windows;

namespace DayTrace.Desktop;

internal sealed class BrowserListener : IDisposable
{
    private readonly CancellationTokenSource stop = new();
    private readonly object gate = new();
    private readonly HashSet<NamedPipeServerStream> connections = [];
    private (NamedPipeServerStream Owner, IntPtr Window, BrowserSnapshot Snapshot)? current;

    public BrowserListener() => _ = AcceptConnectionsAsync(stop.Token);

    public bool Connected
    {
        get { lock (gate) return connections.Count > 0; }
    }

    public BrowserSnapshot? ForWindow(IntPtr window)
    {
        lock (gate) return current is { } state && state.Window == window ? state.Snapshot : null;
    }

    public void ForgetContext()
    {
        lock (gate) current = null;
    }

    private async Task AcceptConnectionsAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            NamedPipeServerStream? pipe = null;
            try
            {
                pipe = new NamedPipeServerStream(BrowserBridge.PipeName, PipeDirection.InOut, 16,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(token).ConfigureAwait(false);
                lock (gate)
                {
                    if (token.IsCancellationRequested) break;
                    connections.Add(pipe);
                }
                _ = ListenAsync(pipe, token);
                pipe = null;
            }
            catch (OperationCanceledException) { break; }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                try { await Task.Delay(500, token).ConfigureAwait(false); }
                catch (OperationCanceledException) { break; }
            }
            finally { pipe?.Dispose(); }
        }
    }

    private async Task ListenAsync(NamedPipeServerStream pipe, CancellationToken token)
    {
        try
        {
            while (await BrowserBridge.ReadAsync(pipe, token).ConfigureAwait(false) is { } message)
            {
                var snapshot = JsonSerializer.Deserialize<BrowserSnapshot>(message);
                if (snapshot is not null)
                {
                    // Chrome window IDs and Win32 HWNDs are unrelated. Associate the
                    // snapshot with the foreground Chrome HWND at reception.
                    var foreground = snapshot.TabId.HasValue ? WindowsActivity.ReadForeground(includeTitle: false) : null;
                    lock (gate)
                    {
                        if (foreground?.ProcessName.Equals("chrome", StringComparison.OrdinalIgnoreCase) == true)
                            current = (pipe, foreground.Window, snapshot);
                        else if (current?.Owner == pipe)
                            current = null;
                    }
                }

                await BrowserBridge.WriteAsync(pipe, true, token).ConfigureAwait(false);
            }
        }
        catch (Exception error) when (error is IOException or ObjectDisposedException or InvalidDataException
            or OperationCanceledException or JsonException or DecoderFallbackException)
        {
            // A disconnected or invalid client must not leave stale browser context.
        }
        finally
        {
            lock (gate)
            {
                connections.Remove(pipe);
                if (current?.Owner == pipe) current = null;
            }
            pipe.Dispose();
        }
    }

    public void DisconnectClients()
    {
        lock (gate)
        {
            foreach (var pipe in new List<NamedPipeServerStream>(connections)) pipe.Dispose();
            connections.Clear();
            current = null;
        }
    }

    public void Dispose()
    {
        stop.Cancel();
        DisconnectClients();
        stop.Dispose();
    }
}

using System.IO.Pipes;
using System.Text;
using DayTrace.Core;
using DayTrace.Windows;

if (args.Length == 0 || !ChromeRegistration.Allows(args[0])) return 1;

using var input = Console.OpenStandardInput();
using var output = Console.OpenStandardOutput();
using var pipe = new NamedPipeClientStream(".", BrowserBridge.PipeName, PipeDirection.InOut,
    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
var protocol = new NativeSession();
var probeBuffer = new byte[1];
try
{
    var next = BrowserBridge.ReadAsync(input);
    while (true)
    {
        string? body;
        try
        {
            if (pipe.IsConnected && !next.IsCompleted)
            {
                // Between requests Desktop never writes. EOF (or an error) means this
                // session is over even if Chrome stays on the same tab.
                using var cancelProbe = new CancellationTokenSource();
                var probe = pipe.ReadAsync(probeBuffer.AsMemory(), cancelProbe.Token).AsTask();
                if (await Task.WhenAny(next, probe) == probe)
                {
                    await probe;
                    return 0;
                }

                cancelProbe.Cancel();
                try
                {
                    await probe;
                    return 0;
                }
                catch (OperationCanceledException) when (cancelProbe.IsCancellationRequested) { }
            }
            body = await next;
        }
        catch (DecoderFallbackException)
        {
            await BrowserBridge.WriteAsync(output, NativeSession.Error("invalid_utf8", null));
            next = BrowserBridge.ReadAsync(input);
            continue;
        }

        if (body is null) return 0;
        next = BrowserBridge.ReadAsync(input);
        var chromeClosed = false;
        var response = await protocol.AcceptAsync(body, async snapshot =>
        {
            try
            {
                if (!pipe.IsConnected)
                {
                    if (snapshot is not null) return false;
                    using var stopWaiting = new CancellationTokenSource();
                    var connect = pipe.ConnectAsync(stopWaiting.Token);
                    // The initial hello stays open until Desktop is running. Chrome
                    // sends its first snapshot only after the handshake succeeds.
                    if (await Task.WhenAny(connect, next) == next && !connect.IsCompleted)
                    {
                        chromeClosed = true;
                        stopWaiting.Cancel();
                    }
                    await connect;
                    if (chromeClosed) return false;
                }

                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                await BrowserBridge.WriteAsync(pipe, snapshot, timeout.Token);
                return await BrowserBridge.ReadAsync(pipe, timeout.Token) == "true";
            }
            catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException or InvalidOperationException)
            {
                return false;
            }
        });
        if (chromeClosed) return 0;
        await BrowserBridge.WriteAsync(output, response);
    }
}
catch (Exception error) when (error is IOException or InvalidDataException)
{
    // Stdout belongs to Chrome's binary protocol. Do not log browsing metadata.
    return 1;
}

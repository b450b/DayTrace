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
    while (true)
    {
        string? body;
        try
        {
            var next = BrowserBridge.ReadAsync(input);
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
            continue;
        }

        if (body is null) return 0;
        var response = await protocol.AcceptAsync(body, async snapshot =>
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            try
            {
                if (!pipe.IsConnected) await pipe.ConnectAsync(timeout.Token);
                await BrowserBridge.WriteAsync(pipe, snapshot, timeout.Token);
                return await BrowserBridge.ReadAsync(pipe, timeout.Token) == "true";
            }
            catch (Exception error) when (error is IOException or TimeoutException or OperationCanceledException or InvalidOperationException)
            {
                return false;
            }
        });
        await BrowserBridge.WriteAsync(output, response);
    }
}
catch (Exception error) when (error is IOException or InvalidDataException)
{
    // Stdout belongs to Chrome's binary protocol. Do not log browsing metadata.
    return 1;
}

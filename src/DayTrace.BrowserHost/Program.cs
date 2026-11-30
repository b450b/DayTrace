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
try
{
    while (true)
    {
        string? body;
        try { body = await BrowserBridge.ReadAsync(input); }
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

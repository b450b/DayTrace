using System;
using System.Buffers.Binary;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace DayTrace.Core;

public sealed record BrowserSnapshot(long? TabId, long? WindowId, string? Title, string? Domain);

public static class BrowserBridge
{
    public const string HostName = "com.daytrace.browser_host";
    public const string PipeName = "DayTrace.Browser.v1";
    private const int MaxLength = 16 * 1024;
    private static readonly UTF8Encoding StrictUtf8 = new(false, true);

    public static async Task<string?> ReadAsync(Stream stream, CancellationToken cancellationToken = default)
    {
        var header = new byte[4];
        if (await stream.ReadAsync(header.AsMemory(0, 1), cancellationToken) == 0) return null;
        await stream.ReadExactlyAsync(header.AsMemory(1), cancellationToken);
        var length = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (length is <= 0 or > MaxLength) throw new InvalidDataException("Invalid frame size.");
        var body = new byte[length];
        await stream.ReadExactlyAsync(body, cancellationToken);
        return StrictUtf8.GetString(body);
    }

    public static async Task WriteAsync(Stream stream, object? message, CancellationToken cancellationToken = default)
    {
        var body = JsonSerializer.SerializeToUtf8Bytes(message);
        var frame = new byte[4 + body.Length];
        BinaryPrimitives.WriteInt32LittleEndian(frame, body.Length);
        body.CopyTo(frame, 4);
        await stream.WriteAsync(frame, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }
}

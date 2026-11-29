using System;
using System.IO;
using System.Text.Json;
using DayTrace.Core;

namespace DayTrace.Storage;

public sealed class UserSettings(string path)
{
    public RecordingSettings Read()
    {
        if (!File.Exists(path)) return RecordingSettings.Default;
        var settings = JsonSerializer.Deserialize<RecordingSettings>(File.ReadAllText(path));
        if (settings is not { IdleSeconds: >= 15 and <= 3600, ExcludedApps: not null, ExcludedDomains: not null })
            throw new InvalidDataException("Invalid DayTrace settings.");
        return settings;
    }

    public void Write(RecordingSettings settings)
    {
        var temporary = path + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(settings));
        File.Move(temporary, path, overwrite: true);
    }
}

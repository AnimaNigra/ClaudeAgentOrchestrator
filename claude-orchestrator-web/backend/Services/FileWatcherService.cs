using System.Collections.Concurrent;

namespace ClaudeOrchestrator.Services;

public class FileWatcherService : IDisposable
{
    public event Action<string, long>? FileChanged;
    public event Action<string>? FileDeleted;
    public event Action<string>? WatchFailed;

    private readonly ConcurrentDictionary<string, WatchEntry> _entries = new();
    private readonly object _lock = new();

    private class WatchEntry
    {
        public FileSystemWatcher Watcher = null!;
        public int RefCount;
        public int ConsecutiveFailures;
        public System.Timers.Timer? Debounce;
        public bool Disposed;
    }

    public void Watch(string absolutePath)
    {
        var normalized = Path.GetFullPath(absolutePath);
        lock (_lock)
        {
            if (_entries.TryGetValue(normalized, out var existing))
            {
                existing.RefCount++;
                return;
            }

            var dir = Path.GetDirectoryName(normalized)!;
            var name = Path.GetFileName(normalized);
            var w = new FileSystemWatcher(dir, name)
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName,
                EnableRaisingEvents = true
            };

            var entry = new WatchEntry { Watcher = w, RefCount = 1 };

            w.Changed += (_, __) => OnChanged(normalized, entry);
            w.Created += (_, __) => OnChanged(normalized, entry);
            w.Deleted += (_, __) => OnChanged(normalized, entry);
            w.Renamed += (_, __) => OnChanged(normalized, entry);
            w.Error += (_, e) => OnError(normalized, entry);

            _entries[normalized] = entry;
        }
    }

    public void Unwatch(string absolutePath)
    {
        var normalized = Path.GetFullPath(absolutePath);
        lock (_lock)
        {
            if (!_entries.TryGetValue(normalized, out var entry)) return;
            entry.RefCount--;
            if (entry.RefCount <= 0)
            {
                entry.Disposed = true;
                entry.Watcher.EnableRaisingEvents = false;
                entry.Watcher.Dispose();
                entry.Debounce?.Dispose();
                _entries.TryRemove(normalized, out _);
            }
        }
    }

    private void OnChanged(string path, WatchEntry entry)
    {
        // Debounce 100ms — editors often write twice in rapid succession, and an
        // atomic replace raises Deleted/Created/Renamed almost simultaneously.
        // Events arrive on thread-pool threads, so the timer swap is serialized.
        lock (_lock)
        {
            if (entry.Disposed) return;
            entry.Debounce?.Stop();
            entry.Debounce?.Dispose();
            var t = new System.Timers.Timer(100) { AutoReset = false };
            entry.Debounce = t;
            t.Elapsed += (_, __) => OnDebounced(path, entry);
            t.Start();
        }
    }

    private void OnDebounced(string path, WatchEntry entry)
    {
        try
        {
            if (!File.Exists(path))
            {
                entry.ConsecutiveFailures = 0;
                FileDeleted?.Invoke(path);
                return;
            }
            var mtime = new DateTimeOffset(File.GetLastWriteTimeUtc(path))
                .ToUnixTimeMilliseconds();
            entry.ConsecutiveFailures = 0;
            FileChanged?.Invoke(path, mtime);
        }
        catch
        {
            entry.ConsecutiveFailures++;
            if (entry.ConsecutiveFailures >= 3)
                WatchFailed?.Invoke(path);
        }
    }

    private void OnError(string path, WatchEntry entry)
    {
        entry.ConsecutiveFailures++;
        if (entry.ConsecutiveFailures >= 3)
            WatchFailed?.Invoke(path);
    }

    public void Dispose()
    {
        lock (_lock)
        {
            foreach (var entry in _entries.Values)
            {
                entry.Disposed = true;
                entry.Watcher.Dispose();
                entry.Debounce?.Dispose();
            }
            _entries.Clear();
        }
    }
}

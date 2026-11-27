using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class FileWatcherServiceTests : IDisposable
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(3);

    private readonly string _dir =
        Path.Combine(Path.GetTempPath(), "fws-" + Guid.NewGuid().ToString("N"));
    private readonly FileWatcherService _watcher = new();

    public FileWatcherServiceTests() => Directory.CreateDirectory(_dir);

    public void Dispose()
    {
        _watcher.Dispose();
        try { Directory.Delete(_dir, true); } catch { }
    }

    private string CreateFile(string content = "puvodni")
    {
        var path = Path.GetFullPath(Path.Combine(_dir, "soubor.txt"));
        File.WriteAllText(path, content);
        return path;
    }

    private static async Task<bool> WaitAsync(Task t) =>
        await Task.WhenAny(t, Task.Delay(Timeout)) == t;

    [Fact]
    public async Task Smazani_VyvolaFileDeleted()
    {
        var path = CreateFile();
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        _watcher.FileDeleted += p => tcs.TrySetResult(p);
        _watcher.Watch(path);

        File.Delete(path);

        Assert.True(await WaitAsync(tcs.Task), "FileDeleted nedorazilo");
        Assert.Equal(path, await tcs.Task);
    }

    [Fact]
    public async Task NahrazeniPresMove_VyvolaFileChanged()
    {
        var path = CreateFile();
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var deleted = false;
        _watcher.FileChanged += (p, _) => tcs.TrySetResult(p);
        _watcher.FileDeleted += _ => deleted = true;
        _watcher.Watch(path);

        var tmp = path + ".tmp";
        File.WriteAllText(tmp, "nove");
        File.Move(tmp, path, overwrite: true);

        Assert.True(await WaitAsync(tcs.Task), "FileChanged nedorazilo");
        Assert.Equal(path, await tcs.Task);
        Assert.False(deleted);
    }

    [Fact]
    public async Task SmazaniAZnovuVytvoreni_VyvolaFileChanged()
    {
        var path = CreateFile();
        var tcs = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var deleted = false;
        _watcher.FileChanged += (p, _) => tcs.TrySetResult(p);
        _watcher.FileDeleted += _ => deleted = true;
        _watcher.Watch(path);

        File.Delete(path);
        File.WriteAllText(path, "znovu");

        Assert.True(await WaitAsync(tcs.Task), "FileChanged nedorazilo");
        Assert.False(deleted);
    }

    [Fact]
    public async Task ZmenaObsahu_StaleVyvolaFileChanged()
    {
        var path = CreateFile();
        var tcs = new TaskCompletionSource<(string, long)>(TaskCreationOptions.RunContinuationsAsynchronously);
        _watcher.FileChanged += (p, m) => tcs.TrySetResult((p, m));
        _watcher.Watch(path);

        File.WriteAllText(path, "zmeneny obsah");

        Assert.True(await WaitAsync(tcs.Task), "FileChanged nedorazilo");
        var (p, mtime) = await tcs.Task;
        Assert.Equal(path, p);
        Assert.True(mtime > 0);
    }
}

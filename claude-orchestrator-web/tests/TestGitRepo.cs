using System.Diagnostics;

namespace ClaudeOrchestrator.Tests;

/// <summary>Temporary git repository under the system temp directory for tests.</summary>
public sealed class TestGitRepo : IDisposable
{
    public static readonly bool GitAvailable = DetectGit();

    public string Root { get; }

    public TestGitRepo()
    {
        Root = Path.Combine(Path.GetTempPath(), "cao-git-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Root);
        Git("init -q -b main");
        Git("config core.autocrlf false");
    }

    public void Write(string rel, string content) => WriteBytes(rel, System.Text.Encoding.UTF8.GetBytes(content));

    public void WriteBytes(string rel, byte[] b)
    {
        var full = Path.Combine(Root, rel);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllBytes(full, b);
    }

    /// <summary>Runs git with space-separated args in the repo root; throws on non-zero exit.</summary>
    public string Git(string args)
    {
        var psi = NewPsi(Root);
        foreach (var a in args.Split(' ', StringSplitOptions.RemoveEmptyEntries)) psi.ArgumentList.Add(a);
        return Run(psi);
    }

    public void Commit(string msg)
    {
        Git("add -A");
        var psi = NewPsi(Root);
        foreach (var a in new[] { "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=", "commit", "-q", "-m", msg })
            psi.ArgumentList.Add(a);
        Run(psi);
    }

    public void Dispose()
    {
        try
        {
            foreach (var f in Directory.EnumerateFiles(Root, "*", SearchOption.AllDirectories))
                File.SetAttributes(f, FileAttributes.Normal);
            Directory.Delete(Root, true);
        }
        catch { /* best effort */ }
    }

    private static ProcessStartInfo NewPsi(string cwd) => new("git")
    {
        WorkingDirectory = cwd,
        RedirectStandardOutput = true,
        RedirectStandardError = true,
        UseShellExecute = false,
        CreateNoWindow = true,
    };

    private static string Run(ProcessStartInfo psi)
    {
        using var p = Process.Start(psi)!;
        var err = p.StandardError.ReadToEndAsync();
        var output = p.StandardOutput.ReadToEnd();
        p.WaitForExit();
        if (p.ExitCode != 0)
            throw new InvalidOperationException($"git {string.Join(' ', psi.ArgumentList)} failed ({p.ExitCode}): {err.Result}");
        return output;
    }

    private static bool DetectGit()
    {
        try
        {
            var psi = NewPsi(Path.GetTempPath());
            psi.ArgumentList.Add("--version");
            Run(psi);
            return true;
        }
        catch { return false; }
    }
}

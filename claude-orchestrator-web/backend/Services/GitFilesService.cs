using System.Diagnostics;
using System.Text;

namespace ClaudeOrchestrator.Services;

/// <summary>Jeden záznam z <c>git status</c>. <c>Status</c>: M, A, D, R, U (untracked), C (konflikt).</summary>
public sealed record GitStatusEntry(string Path, string Status, string? OldPath);

/// <summary>Tenký obal nad git CLI pro panel souborů agenta. Výstup se čte jako bajty a dekóduje jako UTF-8.</summary>
public class GitFilesService
{
    private static readonly HashSet<string> Unmerged = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"];

    public async Task<string?> GetTopLevelAsync(string cwd)
    {
        try
        {
            var (exit, stdout) = await RunGitAsync(cwd, ["rev-parse", "--show-toplevel"], null);
            if (exit != 0) return null;
            var top = Encoding.UTF8.GetString(stdout).Trim();
            return top.Length == 0 ? null : Path.GetFullPath(top);
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or IOException or InvalidOperationException)
        {
            return null; // git není nainstalovaný nebo cwd neexistuje
        }
    }

    public async Task<string> GetBranchAsync(string root)
    {
        var (exit, stdout) = await RunGitAsync(root, ["branch", "--show-current"], null);
        var branch = exit == 0 ? Encoding.UTF8.GetString(stdout).Trim() : "";
        if (branch.Length > 0) return branch;

        // detached HEAD (nebo repo bez commitu): krátký hash, jinak prázdný řetězec
        var (exit2, stdout2) = await RunGitAsync(root, ["rev-parse", "--short", "HEAD"], null);
        return exit2 == 0 ? Encoding.UTF8.GetString(stdout2).Trim() : "";
    }

    public async Task<IReadOnlyList<GitStatusEntry>> GetStatusAsync(string root)
    {
        var (exit, stdout) = await RunGitAsync(root, ["status", "--porcelain=v1", "-z", "-uall"], null);
        return exit == 0 ? ParsePorcelainZ(Encoding.UTF8.GetString(stdout)) : [];
    }

    public async Task<byte[]?> ShowHeadAsync(string root, string relPath)
    {
        var (exit, stdout) = await RunGitAsync(root, ["show", "HEAD:" + relPath], null);
        return exit == 0 ? stdout : null;
    }

    public async Task<HashSet<string>> GetIgnoredAsync(string root, IReadOnlyCollection<string> relPaths)
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        if (relPaths.Count == 0) return result;

        var input = Encoding.UTF8.GetBytes(string.Concat(relPaths.Select(p => p + "\0")));
        var (exit, stdout) = await RunGitAsync(root, ["check-ignore", "-z", "--stdin"], input);
        if (exit != 0 && exit != 1) return result; // 1 = nic ignorovaného, 128 = skutečná chyba

        var requested = relPaths as HashSet<string> ?? relPaths.ToHashSet(StringComparer.Ordinal);
        foreach (var p in Encoding.UTF8.GetString(stdout).Split('\0', StringSplitOptions.RemoveEmptyEntries))
            if (requested.Contains(p)) result.Add(p);
        return result;
    }

    internal static IReadOnlyList<GitStatusEntry> ParsePorcelainZ(string output)
    {
        var records = output.Split('\0', StringSplitOptions.RemoveEmptyEntries);
        var list = new List<GitStatusEntry>();
        for (var i = 0; i < records.Length; i++)
        {
            var rec = records[i];
            if (rec.Length < 4) continue;
            var xy = rec[..2];
            var x = xy[0];
            var y = xy[1];
            var path = rec[3..];

            // rename/copy jsou následovány záznamem s původní cestou
            var hasSource = x is 'R' or 'C' || y is 'R' or 'C';
            string? source = hasSource && i + 1 < records.Length ? records[++i] : null;

            if (Unmerged.Contains(xy)) list.Add(new(path, "C", null));
            else if (xy == "??") list.Add(new(path, "U", null));
            else if (x == 'D' || y == 'D') list.Add(new(path, "D", null));
            else if (x == 'R') list.Add(new(path, "R", source));
            else if (x == 'C' || x == 'A') list.Add(new(path, "A", null));
            else list.Add(new(path, "M", null));
        }
        return list;
    }

    private static async Task<(int Exit, byte[] Stdout)> RunGitAsync(string cwd, string[] args, byte[]? stdin)
    {
        var psi = new ProcessStartInfo("git")
        {
            WorkingDirectory = cwd,
            RedirectStandardInput = stdin != null,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        // status/check-ignore nesmí brát index.lock, jinak by rušily git příkazy běžícího agenta
        psi.Environment["GIT_OPTIONAL_LOCKS"] = "0";

        using var proc = Process.Start(psi)
            ?? throw new InvalidOperationException("Nepodařilo se spustit proces git.");

        // stdout i stderr se čtou souběžně, aby se proces při velkém výstupu nezablokoval
        var stdoutTask = ReadAllAsync(proc.StandardOutput.BaseStream);
        var stderrTask = proc.StandardError.BaseStream.CopyToAsync(Stream.Null);

        if (stdin != null)
        {
            try
            {
                await proc.StandardInput.BaseStream.WriteAsync(stdin);
                await proc.StandardInput.BaseStream.FlushAsync();
            }
            catch (IOException) { /* git skončil dřív, než přečetl vstup */ }
            finally { proc.StandardInput.Close(); }
        }

        var stdout = await stdoutTask;
        await stderrTask;
        await proc.WaitForExitAsync();
        return (proc.ExitCode, stdout);
    }

    private static async Task<byte[]> ReadAllAsync(Stream s)
    {
        using var ms = new MemoryStream();
        await s.CopyToAsync(ms);
        return ms.ToArray();
    }
}

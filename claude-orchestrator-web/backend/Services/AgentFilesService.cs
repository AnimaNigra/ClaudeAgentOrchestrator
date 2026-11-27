using System.Text;

namespace ClaudeOrchestrator.Services;

/// <summary><c>CwdPath</c> je relativní ke kořeni s lomítky, <c>""</c> když cwd = kořen.</summary>
public sealed record FilesInfo(string Root, string CwdPath, bool IsGitRepo, string Branch);

public sealed record FileTreeEntry(string Name, string Path, bool IsDir, bool Ignored);

public sealed record FileTreeListing(IReadOnlyList<FileTreeEntry> Entries, int Total);

public sealed record FileContent(
    string Path, string FullPath, string Content, long Mtime,
    bool HasBom, string Eol, bool IsBinary, bool TooLarge, bool ReadOnly);

/// <summary>Při konfliktu je <c>Mtime</c> aktuální čas změny na disku.</summary>
public sealed record SaveResult(bool Conflict, long Mtime);

/// <summary>Backend panelu souborů agenta: strom, čtení, HEAD verze a uložení s kontrolou konfliktu.</summary>
public class AgentFilesService(GitFilesService git)
{
    public const int MaxEntries = 2000;
    public const long MaxFileBytes = 5 * 1024 * 1024;

    public static readonly IReadOnlySet<string> HiddenNames =
        new HashSet<string>([".git", "node_modules", "bin", "obj", ".vs"], StringComparer.OrdinalIgnoreCase);

    public async Task<FilesInfo> GetInfoAsync(string cwd)
    {
        var top = await git.GetTopLevelAsync(cwd);
        if (top == null)
            return new FilesInfo(Path.GetFullPath(cwd), "", false, "");

        var rel = Path.GetRelativePath(top, Path.GetFullPath(cwd)).Replace('\\', '/');
        var branch = await git.GetBranchAsync(top);
        return new FilesInfo(top, rel == "." ? "" : rel, true, branch);
    }

    public async Task<FileTreeListing> ListDirAsync(FilesInfo info, string? dir)
    {
        var full = Resolve(info, dir);
        if (!Directory.Exists(full)) throw new DirectoryNotFoundException($"Složka neexistuje: {dir}");

        var relDir = ToRel(info.Root, full);
        var items = Directory.EnumerateFileSystemEntries(full)
            .Select(p => (Name: Path.GetFileName(p), IsDir: Directory.Exists(p)))
            .Where(e => !HiddenNames.Contains(e.Name))
            .OrderBy(e => e.IsDir ? 0 : 1)
            .ThenBy(e => e.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var page = items.Take(MaxEntries).ToList();

        string RelOf(string name) => relDir.Length == 0 ? name : relDir + "/" + name;

        var ignored = new HashSet<string>(StringComparer.Ordinal);
        var allIgnored = false;
        if (info.IsGitRepo)
        {
            if (relDir.Length > 0 && (await git.GetIgnoredAsync(info.Root, [relDir + "/"])).Count > 0)
                allIgnored = true; // celá složka je ignorovaná, děti netřeba dotazovat
            else
                ignored = await git.GetIgnoredAsync(info.Root,
                    page.Select(e => RelOf(e.Name) + (e.IsDir ? "/" : "")).ToList());
        }

        var entries = page
            .Select(e => new FileTreeEntry(e.Name, RelOf(e.Name), e.IsDir,
                allIgnored || ignored.Contains(RelOf(e.Name) + (e.IsDir ? "/" : ""))))
            .ToList();
        return new FileTreeListing(entries, items.Count);
    }

    public FileContent? ReadFile(FilesInfo info, string path)
    {
        var full = Resolve(info, path);
        var fi = new FileInfo(full);
        if (!fi.Exists) return null;

        var rel = ToRel(info.Root, full);
        var mtime = MtimeOf(full);
        if (fi.Length > MaxFileBytes)
            return new FileContent(rel, full, "", mtime, false, "lf", false, TooLarge: true, ReadOnly: true);

        var d = TextFileCodec.Decode(File.ReadAllBytes(full));
        return new FileContent(rel, full, d.Content, mtime, d.HasBom, d.Eol, d.IsBinary, false, d.ReadOnly);
    }

    public async Task<FileContent?> ReadHeadAsync(FilesInfo info, string path)
    {
        var full = Resolve(info, path);
        if (!info.IsGitRepo) return null;

        var rel = ToRel(info.Root, full);
        var bytes = await git.ShowHeadAsync(info.Root, rel);
        if (bytes == null) return null;

        if (bytes.Length > MaxFileBytes)
            return new FileContent(rel, full, "", 0, false, "lf", false, TooLarge: true, ReadOnly: true);

        var d = TextFileCodec.Decode(bytes);
        return new FileContent(rel, full, d.Content, 0, d.HasBom, d.Eol, d.IsBinary, false, d.ReadOnly);
    }

    public SaveResult Save(FilesInfo info, string path, string content, long? expectedMtime, bool force, bool hasBom, string eol)
    {
        var full = Resolve(info, path);
        var fi = new FileInfo(full);
        if (fi.Exists)
        {
            if (fi.Length > MaxFileBytes)
                throw new InvalidOperationException("Soubor je příliš velký pro úpravy.");
            var existing = TextFileCodec.Decode(File.ReadAllBytes(full));
            if (existing.IsBinary || existing.ReadOnly)
                throw new InvalidOperationException("Soubor je binární nebo jen pro čtení.");

            var current = MtimeOf(full);
            if (!force && current != expectedMtime) return new SaveResult(true, current);
        }
        else if (!Directory.Exists(Path.GetDirectoryName(full)))
        {
            throw new InvalidOperationException("Nadřazená složka souboru neexistuje.");
        }

        File.WriteAllBytes(full, TextFileCodec.Encode(content, hasBom, eol));
        return new SaveResult(false, MtimeOf(full));
    }

    private static string Resolve(FilesInfo info, string? relative)
    {
        var r = LocalFilePath.ResolveUnderRoot(info.Root, relative);
        if (!r.Ok) throw new ArgumentException(r.Message, nameof(relative));
        return r.FullPath;
    }

    private static string ToRel(string root, string full)
    {
        var rel = Path.GetRelativePath(root, full).Replace('\\', '/');
        return rel == "." ? "" : rel;
    }

    private static long MtimeOf(string full) =>
        new DateTimeOffset(File.GetLastWriteTimeUtc(full)).ToUnixTimeMilliseconds();
}

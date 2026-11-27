using System.Text;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class AgentFilesServiceTests
{
    private static AgentFilesService Svc() => new(new GitFilesService());

    private sealed class TempDir : IDisposable
    {
        public string Root { get; } = Path.Combine(Path.GetTempPath(), "afs-" + Guid.NewGuid().ToString("N"));
        public TempDir() => Directory.CreateDirectory(Root);
        public string Write(string rel, string content)
        {
            var p = Path.Combine(Root, rel);
            Directory.CreateDirectory(Path.GetDirectoryName(p)!);
            File.WriteAllText(p, content, new UTF8Encoding(false));
            return p;
        }
        public void Dispose()
        {
            try { Directory.Delete(Root, true); } catch (IOException) { /* best effort */ }
        }
    }

    private static FilesInfo PlainInfo(string root) => new(root, "", false, "");

    private static long MtimeOf(string full) => new DateTimeOffset(File.GetLastWriteTimeUtc(full)).ToUnixTimeMilliseconds();

    [SkippableFact]
    public async Task GetInfo_ZPodslozky_KorenJeRepoACwdPathPodslozka()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("web/a.txt", "x");
        r.Commit("i");
        var info = await Svc().GetInfoAsync(Path.Combine(r.Root, "web"));
        Assert.Equal(Path.GetFullPath(r.Root).TrimEnd('\\', '/'), info.Root.TrimEnd('\\', '/'), ignoreCase: true);
        Assert.Equal("web", info.CwdPath);
        Assert.True(info.IsGitRepo);
        Assert.Equal("main", info.Branch);
    }

    [Fact]
    public async Task GetInfo_MimoGit_KorenJeCwd()
    {
        using var t = new TempDir();
        var info = await Svc().GetInfoAsync(t.Root);
        Assert.Equal("", info.CwdPath);
        Assert.False(info.IsGitRepo);
        Assert.Equal("", info.Branch);
        Assert.Equal(Path.GetFullPath(t.Root), info.Root, ignoreCase: true);
    }

    [Fact]
    public async Task ListDir_SkryteNazvyNaJakekoliUrovni()
    {
        using var t = new TempDir();
        t.Write("src/bin/x.dll", "1");
        t.Write("src/obj/x.o", "1");
        t.Write("src/keep.cs", "1");
        t.Write("node_modules/p/i.js", "1");
        t.Write(".git/HEAD", "1");
        t.Write("a.txt", "1");
        var s = Svc();
        var root = await s.ListDirAsync(PlainInfo(t.Root), "");
        Assert.Equal(["src", "a.txt"], root.Entries.Select(e => e.Name));
        var src = await s.ListDirAsync(PlainInfo(t.Root), "src");
        Assert.Equal(["keep.cs"], src.Entries.Select(e => e.Name));
    }

    [SkippableFact]
    public async Task ListDir_IgnorovaneJsouOznacene()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write(".gitignore", "docs/\n");
        r.Write("docs/x.md", "1");
        r.Write("a.txt", "1");
        r.Commit("i");
        var s = Svc();
        var info = await s.GetInfoAsync(r.Root);
        var root = await s.ListDirAsync(info, "");
        Assert.True(root.Entries.Single(e => e.Name == "docs").Ignored);
        Assert.False(root.Entries.Single(e => e.Name == "a.txt").Ignored);
        var docs = await s.ListDirAsync(info, "docs");
        var x = Assert.Single(docs.Entries);
        Assert.Equal("docs/x.md", x.Path);
        Assert.True(x.Ignored);
    }

    [Fact]
    public async Task ListDir_SlozkyPrvniPakAbecedneBezOhleduNaVelikost()
    {
        using var t = new TempDir();
        Directory.CreateDirectory(Path.Combine(t.Root, "B"));
        Directory.CreateDirectory(Path.Combine(t.Root, "a"));
        t.Write("c.txt", "1");
        t.Write("A.txt", "1");
        var l = await Svc().ListDirAsync(PlainInfo(t.Root), null);
        Assert.Equal(["a", "B", "A.txt", "c.txt"], l.Entries.Select(e => e.Name));
        Assert.Equal([true, true, false, false], l.Entries.Select(e => e.IsDir));
    }

    [Fact]
    public async Task ListDir_Strop2000()
    {
        using var t = new TempDir();
        for (var i = 0; i < 2005; i++) File.WriteAllText(Path.Combine(t.Root, $"f{i:D4}.txt"), "");
        var l = await Svc().ListDirAsync(PlainInfo(t.Root), "");
        Assert.Equal(2000, l.Entries.Count);
        Assert.Equal(2005, l.Total);
    }

    [Fact]
    public async Task ListDir_CestaVracenaSLomitkyADiakritikou()
    {
        using var t = new TempDir();
        t.Write("dokumentace/přehled.md", "1");
        var l = await Svc().ListDirAsync(PlainInfo(t.Root), "dokumentace");
        Assert.Equal("dokumentace/přehled.md", Assert.Single(l.Entries).Path);
    }

    [Fact]
    public async Task ListDir_NeexistujiciSlozka_DirectoryNotFound()
    {
        using var t = new TempDir();
        await Assert.ThrowsAsync<DirectoryNotFoundException>(() => Svc().ListDirAsync(PlainInfo(t.Root), "nope"));
    }

    [Fact]
    public void ReadFile_VracíObsahAMetadata()
    {
        using var t = new TempDir();
        var full = t.Write(Path.Combine("d", "a.txt"), "ahoj\n");
        var c = Svc().ReadFile(PlainInfo(t.Root), "d/a.txt");
        Assert.NotNull(c);
        Assert.Equal("d/a.txt", c.Path);
        Assert.Equal(full, c.FullPath, ignoreCase: true);
        Assert.Equal("ahoj\n", c.Content);
        Assert.False(c.TooLarge);
        Assert.Equal(MtimeOf(full), c.Mtime);
    }

    [Fact]
    public void ReadFile_PrilisVelky_TooLargeBezObsahu()
    {
        using var t = new TempDir();
        File.WriteAllBytes(Path.Combine(t.Root, "big.txt"), new byte[AgentFilesService.MaxFileBytes + 1]);
        var c = Svc().ReadFile(PlainInfo(t.Root), "big.txt");
        Assert.NotNull(c);
        Assert.True(c.TooLarge);
        Assert.Equal("", c.Content);
    }

    [Fact]
    public void ReadFile_NeexistujiciJeNull()
    {
        using var t = new TempDir();
        Assert.Null(Svc().ReadFile(PlainInfo(t.Root), "nope.txt"));
    }

    [Fact]
    public void Save_ShodnyMtime_Ulozi_A_VratiNovyMtime()
    {
        using var t = new TempDir();
        var full = t.Write("a.txt", "old");
        var s = Svc();
        var info = PlainInfo(t.Root);
        var read = s.ReadFile(info, "a.txt")!;
        var r = s.Save(info, "a.txt", "new", read.Mtime, false, false, "lf");
        Assert.False(r.Conflict);
        Assert.Equal("new", File.ReadAllText(full));
        Assert.Equal(MtimeOf(full), r.Mtime);
    }

    [Fact]
    public void Save_JinyMtime_JeKonfliktANicNezapise()
    {
        using var t = new TempDir();
        var full = t.Write("a.txt", "old");
        var s = Svc();
        var info = PlainInfo(t.Root);
        var cur = s.ReadFile(info, "a.txt")!.Mtime;
        var r = s.Save(info, "a.txt", "new", cur - 5000, false, false, "lf");
        Assert.True(r.Conflict);
        Assert.Equal(cur, r.Mtime);
        Assert.Equal("old", File.ReadAllText(full));
    }

    [Fact]
    public void Save_ForcePrepiseIPriKonfliktu()
    {
        using var t = new TempDir();
        var full = t.Write("a.txt", "old");
        var r = Svc().Save(PlainInfo(t.Root), "a.txt", "new", 1, true, false, "lf");
        Assert.False(r.Conflict);
        Assert.Equal("new", File.ReadAllText(full));
    }

    [Fact]
    public void Save_SmazanySouborZnovuVytvori()
    {
        using var t = new TempDir();
        var full = t.Write("d/a.txt", "old");
        File.Delete(full);
        var r = Svc().Save(PlainInfo(t.Root), "d/a.txt", "new", 123, false, false, "lf");
        Assert.False(r.Conflict);
        Assert.Equal("new", File.ReadAllText(full));
    }

    [Fact]
    public void Save_SmazanaSlozka_InvalidOperation()
    {
        using var t = new TempDir();
        Assert.Throws<InvalidOperationException>(() =>
            Svc().Save(PlainInfo(t.Root), "gone/a.txt", "x", null, false, false, "lf"));
    }

    [Fact]
    public void Save_ZachovaBomACrlf()
    {
        using var t = new TempDir();
        var full = Path.Combine(t.Root, "a.txt");
        byte[] bom = [0xEF, 0xBB, 0xBF];
        File.WriteAllBytes(full, [.. bom, .. Encoding.UTF8.GetBytes("a\r\nb\r\n")]);
        var s = Svc();
        var info = PlainInfo(t.Root);
        var read = s.ReadFile(info, "a.txt")!;
        Assert.True(read.HasBom);
        Assert.Equal("crlf", read.Eol);
        s.Save(info, "a.txt", "a\nb\nc\n", read.Mtime, false, read.HasBom, read.Eol);
        Assert.Equal([.. bom, .. Encoding.UTF8.GetBytes("a\r\nb\r\nc\r\n")], File.ReadAllBytes(full));
    }

    [Fact]
    public void Save_ReadOnlySouborHodiInvalidOperation()
    {
        using var t = new TempDir();
        var full = Path.Combine(t.Root, "bin.dat");
        File.WriteAllBytes(full, [1, 0, 2, 0]);
        Assert.Throws<InvalidOperationException>(() =>
            Svc().Save(PlainInfo(t.Root), "bin.dat", "x", null, true, false, "lf"));
        Assert.Equal([1, 0, 2, 0], File.ReadAllBytes(full));
    }

    [SkippableFact]
    public async Task ReadHead_ProSmazanySoubor()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("d/a.txt", "puvodni\n");
        r.Commit("i");
        File.Delete(Path.Combine(r.Root, "d", "a.txt"));
        var s = Svc();
        var info = await s.GetInfoAsync(r.Root);
        var h = await s.ReadHeadAsync(info, "d/a.txt");
        Assert.NotNull(h);
        Assert.Equal("puvodni\n", h.Content);
        Assert.Equal(0, h.Mtime);
        Assert.Equal("d/a.txt", h.Path);
        Assert.Equal(Path.GetFullPath(Path.Combine(r.Root, "d", "a.txt")), h.FullPath, ignoreCase: true);
    }

    [Fact]
    public async Task ReadHead_MimoGitJeNull()
    {
        using var t = new TempDir();
        t.Write("a.txt", "x");
        Assert.Null(await Svc().ReadHeadAsync(PlainInfo(t.Root), "a.txt"));
    }

    [Fact]
    public async Task AnyMethod_TraversalHodiArgumentException()
    {
        using var t = new TempDir();
        var s = Svc();
        var info = PlainInfo(t.Root);
        await Assert.ThrowsAsync<ArgumentException>(() => s.ListDirAsync(info, "../x"));
        Assert.Throws<ArgumentException>(() => s.ReadFile(info, "../x"));
        await Assert.ThrowsAsync<ArgumentException>(() => s.ReadHeadAsync(info, "../x"));
        Assert.Throws<ArgumentException>(() => s.Save(info, "../x", "", null, true, false, "lf"));
    }
}

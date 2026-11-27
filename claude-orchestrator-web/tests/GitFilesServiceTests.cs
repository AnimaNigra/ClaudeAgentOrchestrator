using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class GitFilesServiceTests
{
    private static readonly byte[] Bom = [0xEF, 0xBB, 0xBF];

    [Fact]
    public void Parse_KombinaceXY()
    {
        var e = GitFilesService.ParsePorcelainZ(" M a.cs\0MM b.cs\0AM c.cs\0?? d.cs\0 D e.cs\0UU f.cs\0R  new.cs\0old.cs\0");
        Assert.Equal(["M", "M", "A", "U", "D", "C", "R"], e.Select(x => x.Status));
        Assert.Equal("old.cs", e[^1].OldPath);
        Assert.Equal("new.cs", e[^1].Path);
    }

    [Fact]
    public void Parse_CopySkipsSecondRecord()
    {
        var e = GitFilesService.ParsePorcelainZ("C  copy.cs\0src.cs\0 M z.cs\0");
        Assert.Equal([("copy.cs", "A"), ("z.cs", "M")], e.Select(x => (x.Path, x.Status)));
    }

    [SkippableFact]
    public async Task Status_DiakritikaVCeste()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("dokumentace/přehled.md", "x");
        r.Commit("i");
        r.Write("dokumentace/přehled.md", "y");
        var s = await new GitFilesService().GetStatusAsync(r.Root);
        Assert.Equal(new GitStatusEntry("dokumentace/přehled.md", "M", null), Assert.Single(s));
    }

    [SkippableFact]
    public async Task Status_UntrackedSlozkaPoSouborech()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("k.txt", "0");
        r.Commit("i");
        r.Write("nova/a.txt", "1");
        r.Write("nova/b.txt", "2");
        var s = await new GitFilesService().GetStatusAsync(r.Root);
        Assert.Equal(["nova/a.txt", "nova/b.txt"], s.Select(x => x.Path).Order());
    }

    [SkippableFact]
    public async Task ShowHead_VraciPuvodniBajty()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        byte[] bytes = [.. Bom, .. "řádek1\r\nřádek2\r\n"u8.ToArray()];
        r.WriteBytes("dokumentace/přehled.md", bytes);
        r.Commit("i");
        var got = await new GitFilesService().ShowHeadAsync(r.Root, "dokumentace/přehled.md");
        Assert.Equal(bytes, got);
    }

    [SkippableFact]
    public async Task ShowHead_NeexistujiciVHead_JeNull()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.txt", "1");
        r.Commit("i");
        Assert.Null(await new GitFilesService().ShowHeadAsync(r.Root, "nope.txt"));
    }

    [SkippableFact]
    public async Task TopLevel_ZPodslozky_JeKorenRepa()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("sub/deep/a.txt", "1");
        var top = await new GitFilesService().GetTopLevelAsync(Path.Combine(r.Root, "sub", "deep"));
        Assert.NotNull(top);
        Assert.Equal(Path.GetFullPath(r.Root).TrimEnd('\\', '/'), top!.TrimEnd('\\', '/'), ignoreCase: true);
    }

    [SkippableFact]
    public async Task TopLevel_MimoGit_JeNull()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        var dir = Path.Combine(Path.GetTempPath(), "cao-nogit-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try { Assert.Null(await new GitFilesService().GetTopLevelAsync(dir)); }
        finally { Directory.Delete(dir, true); }
    }

    [SkippableFact]
    public async Task Branch_VraciNazevVetve()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Git("checkout -q -b feature-x");
        r.Write("a.txt", "1");
        r.Commit("i");
        Assert.Equal("feature-x", await new GitFilesService().GetBranchAsync(r.Root));
    }

    [SkippableFact]
    public async Task Ignored_SlozkaASouborVNi()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write(".gitignore", "docs/\n*.log\n");
        r.Write("docs/x.md", "1");
        r.Write("a.log", "1");
        r.Write("a.cs", "1");
        var ign = await new GitFilesService().GetIgnoredAsync(r.Root, ["docs/", "a.log", "a.cs", "docs/x.md"]);
        Assert.Equal(["a.log", "docs/", "docs/x.md"], ign.Order());
    }

    [SkippableFact]
    public async Task Ignored_NicIgnorovaneho_JePrazdne()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.cs", "1");
        Assert.Empty(await new GitFilesService().GetIgnoredAsync(r.Root, ["a.cs"]));
    }
}

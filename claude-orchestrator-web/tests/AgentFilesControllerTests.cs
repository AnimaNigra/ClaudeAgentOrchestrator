using System.Text.Json;
using ClaudeOrchestrator.Controllers;
using ClaudeOrchestrator.Models;
using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaudeOrchestrator.Tests;

public class AgentFilesControllerTests
{
    private static (AgentFilesController Ctrl, AgentManager Mgr) Make(string? cwd)
    {
        var mgr = new AgentManager();
        if (cwd != null) mgr.AddAgentForTests(new Agent { Id = "a", Cwd = cwd });
        var git = new GitFilesService();
        return (new AgentFilesController(mgr, new AgentFilesService(git), git), mgr);
    }

    private static JsonElement Json(object? v) =>
        JsonSerializer.SerializeToElement(v, new JsonSerializerOptions(JsonSerializerDefaults.Web));

    [Fact]
    public async Task Info_NeznamyAgent_Je404()
    {
        var (c, _) = Make(null);
        var res = Assert.IsType<NotFoundObjectResult>(await c.Info("nope"));
        Assert.True(Json(res.Value).TryGetProperty("error", out _));
    }

    [Fact]
    public async Task Info_AgentBezCwd_Je404()
    {
        var (c, m) = Make(null);
        m.AddAgentForTests(new Agent { Id = "x", Cwd = null });
        Assert.IsType<NotFoundObjectResult>(await c.Info("x"));
    }

    [SkippableFact]
    public async Task Tree_Traversal_Je400()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        var (c, _) = Make(r.Root);
        var res = Assert.IsType<BadRequestObjectResult>(await c.Tree("a", ".."));
        Assert.True(Json(res.Value).TryGetProperty("error", out _));
    }

    [SkippableFact]
    public async Task Tree_NeexistujiciSlozka_Je404()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        var (c, _) = Make(r.Root);
        Assert.IsType<NotFoundObjectResult>(await c.Tree("a", "neni"));
    }

    [SkippableFact]
    public async Task Content_VratiObsah()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.txt", "ahoj");
        var (c, _) = Make(r.Root);
        var res = Assert.IsType<OkObjectResult>(await c.GetContent("a", "a.txt"));
        Assert.Equal("ahoj", Json(res.Value).GetProperty("content").GetString());
    }

    [SkippableFact]
    public async Task Content_Chybejici_Je404()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        var (c, _) = Make(r.Root);
        Assert.IsType<NotFoundObjectResult>(await c.GetContent("a", "neni.txt"));
    }

    [SkippableFact]
    public async Task Status_MimoGit_JePrazdny()
    {
        var dir = Path.Combine(Path.GetTempPath(), "afc-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            var (c, _) = Make(dir);
            var info = await new AgentFilesService(new GitFilesService()).GetInfoAsync(dir);
            Skip.If(info.IsGitRepo, "temp je uvnitř git repa");
            var res = Assert.IsType<OkObjectResult>(await c.Status("a"));
            Assert.Equal(0, Json(res.Value).GetProperty("files").GetArrayLength());
        }
        finally { Directory.Delete(dir, true); }
    }

    [SkippableFact]
    public async Task Put_Konflikt_Je409SCurrentMtime()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.txt", "x");
        var (c, _) = Make(r.Root);
        var res = Assert.IsType<ConflictObjectResult>(
            await c.PutContent("a", new SaveFileRequest("a.txt", "y", 1, false, false, "lf")));
        Assert.True(Json(res.Value).GetProperty("currentMtime").GetInt64() > 1);
        Assert.Equal("x", File.ReadAllText(Path.Combine(r.Root, "a.txt")));
    }

    [SkippableFact]
    public async Task Put_ZamcenySoubor_Je409BezCurrentMtime()
    {
        // Sdílení odepřeno (soubor drží jiný proces): 409 s chybou, ale bez currentMtime -
        // frontend podle chybějícího currentMtime pozná, že nejde o konflikt verzí.
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.txt", "x");
        var (c, _) = Make(r.Root);
        using (new FileStream(Path.Combine(r.Root, "a.txt"), FileMode.Open, FileAccess.ReadWrite, FileShare.None))
        {
            var res = Assert.IsType<ConflictObjectResult>(
                await c.PutContent("a", new SaveFileRequest("a.txt", "y", null, true, false, "lf")));
            var body = Json(res.Value);
            Assert.False(string.IsNullOrEmpty(body.GetProperty("error").GetString()));
            Assert.False(body.TryGetProperty("currentMtime", out _));
        }
        Assert.Equal("x", File.ReadAllText(Path.Combine(r.Root, "a.txt")));
    }

    [SkippableFact]
    public async Task Put_Uspech_VratiMtime()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.Write("a.txt", "x");
        var (c, _) = Make(r.Root);
        var res = Assert.IsType<OkObjectResult>(
            await c.PutContent("a", new SaveFileRequest("a.txt", "y", null, true, false, "lf")));
        Assert.True(Json(res.Value).GetProperty("mtime").GetInt64() > 0);
        Assert.Equal("y", File.ReadAllText(Path.Combine(r.Root, "a.txt")));
    }

    [SkippableFact]
    public async Task Put_ReadOnly_Je400()
    {
        Skip.IfNot(TestGitRepo.GitAvailable);
        using var r = new TestGitRepo();
        r.WriteBytes("b.bin", [0, 1, 2, 0, 0, 3]);
        var (c, _) = Make(r.Root);
        Assert.IsType<BadRequestObjectResult>(
            await c.PutContent("a", new SaveFileRequest("b.bin", "y", null, true, false, "lf")));
    }
}

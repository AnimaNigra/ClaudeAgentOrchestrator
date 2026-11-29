using ClaudeOrchestrator.Controllers;
using ClaudeOrchestrator.Models;
using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace ClaudeOrchestrator.Tests;

/// <summary>Which model an agent runs on: the explicit choice, or for a resumed session the one it started on.</summary>
public class OllamaModelResolutionTests : IDisposable
{
    private readonly string _tempDir;
    private readonly AgentHistoryService _history;
    private readonly AgentManager _manager;

    public OllamaModelResolutionTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
        Directory.CreateDirectory(_tempDir);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["DataDir"] = _tempDir })
            .Build();
        _history = new AgentHistoryService(config);
        _manager = new AgentManager(historyService: _history);
    }

    public void Dispose() => Directory.Delete(_tempDir, recursive: true);

    private Task Save(string sessionId, string? model, DateTime? createdAt = null) =>
        _history.SaveAgentAsync(new Agent
        {
            Name = "a", SessionId = sessionId, OllamaModel = model,
            CreatedAt = createdAt ?? DateTime.UtcNow,
        });

    [Fact]
    public async Task Historie_UlozeniZachovaOllamaModel()
    {
        await Save("s1", "glm-5.3-flash:cloud");

        var records = await _history.GetAllAsync();

        Assert.Equal("glm-5.3-flash:cloud", Assert.Single(records).OllamaModel);
    }

    [Fact]
    public async Task FindBySessionId_VraciNejnovejsi()
    {
        await Save("s1", "b:cloud", new DateTime(2026, 11, 2, 0, 0, 0, DateTimeKind.Utc));
        await Save("s1", "a:cloud", new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc));

        Assert.Equal("b:cloud", (await _history.FindBySessionIdAsync("s1"))?.OllamaModel);
        Assert.Null(await _history.FindBySessionIdAsync("neznama"));
    }

    [Fact]
    public async Task ResolveOllamaModel_Explicitni_Vyhraje()
    {
        await Save("s1", "a:cloud");

        Assert.Equal("x:cloud", await _manager.ResolveOllamaModelAsync("x:cloud", "s1"));
    }

    [Fact]
    public async Task ResolveOllamaModel_Resume_ZHistorie()
    {
        await Save("s1", "a:cloud");

        Assert.Equal("a:cloud", await _manager.ResolveOllamaModelAsync(null, "s1"));
    }

    [Fact]
    public async Task ResolveOllamaModel_ResumeBezZaznamu_JeClaude()
    {
        await Save("s2", null);

        Assert.Null(await _manager.ResolveOllamaModelAsync(null, "neznama"));
        Assert.Null(await _manager.ResolveOllamaModelAsync(null, "s2"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public async Task ResolveOllamaModel_NoveBezModelu_JeClaude(string? requested)
    {
        Assert.Null(await _manager.ResolveOllamaModelAsync(requested, null));
    }

    [Fact]
    public async Task ResolveOllamaModel_NeplatneJmeno_Vyhodi()
    {
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(
            () => _manager.ResolveOllamaModelAsync("a b", null));

        Assert.Contains("Invalid Ollama model name", ex.Message);
    }

    [Fact]
    public async Task Spawn_NeplatnyModel_Je400()
    {
        var ctrl = new AgentsController(new AgentManager());

        var res = await ctrl.Spawn(new SpawnRequest("x", null, null, "a&b"));

        Assert.IsType<BadRequestObjectResult>(res);
    }

    [Fact]
    public async Task Worktree_NeplatnyModel_Je400PredVytvorenimWorktree()
    {
        // Cwd is no git repo: had the worktree been created first, the error would say so.
        var ctrl = new WorktreeController(new WorktreeService(), new AgentManager());

        var res = Assert.IsType<BadRequestObjectResult>(
            await ctrl.Create(new CreateWorktreeRequest("wt", _tempDir, "a b")));

        Assert.Contains("Invalid Ollama model name", System.Text.Json.JsonSerializer.Serialize(res.Value));
    }
}

using System.Text.Json;
using ClaudeOrchestrator.Controllers;
using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaudeOrchestrator.Tests;

public class HookEndpointsTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "hep-" + Guid.NewGuid().ToString("N"));
    private readonly ConversationHistoryService _hist;
    private readonly AgentsController _ctrl;
    private readonly AgentManager _manager = new();
    private readonly List<(string AgentId, string EventType, object Data)> _events = new();

    public HookEndpointsTests()
    {
        _hist = new ConversationHistoryService(_dir, new ClaudeOrchestrator.Models.HistoryOptions());
        _ctrl = new AgentsController(_manager);
        _manager.AddEventListener((agentId, type, data) =>
        {
            lock (_events) _events.Add((agentId, type, data));
            return Task.CompletedTask;
        });
    }
    public void Dispose() { try { Directory.Delete(_dir, true); } catch { } }

    private static JsonElement Json(string s) => JsonDocument.Parse(s).RootElement;

    [Fact]
    public async Task UserPrompt_UnknownAgent_IsOkNoThrow()
    {
        var body = Json("""{"prompt":"hi","session_id":"s","transcript_path":"x"}""");
        var res = await _ctrl.HookUserPrompt("nope", body, _hist);
        Assert.IsType<OkResult>(res);
    }

    [Fact]
    public async Task SessionStart_Clear_UnknownAgent_IsOkNoThrow()
    {
        var body = Json("""{"source":"clear","session_id":"s"}""");
        var res = await _ctrl.HookSessionStart("nope", body, _hist);
        Assert.IsType<OkResult>(res);
    }

    [Fact]
    public async Task Stop_WithPayload_IsOk()
    {
        var body = Json("""{"session_id":"s","transcript_path":"x","stop_hook_active":false}""");
        var res = await _ctrl.HookStop("nope", body, _hist);
        Assert.IsType<OkResult>(res);
    }

    private List<(string AgentId, string EventType, object Data)> Snapshot()
    {
        lock (_events) return _events.ToList();
    }

    [Fact]
    public async Task Stop_VysleFilesChanged()
    {
        var body = Json("""{"session_id":"s","transcript_path":"x"}""");
        var res = await _ctrl.HookStop("a1", body, _hist);
        Assert.IsType<OkResult>(res);
        Assert.Contains(Snapshot(), e => e.AgentId == "a1" && e.EventType == "files_changed");
    }

    [Fact]
    public async Task PreTool_VysleFilesChangedPredPovolenim()
    {
        _manager.AddAgentForTests(new ClaudeOrchestrator.Models.Agent { Id = "a1" });
        var body = Json("""{"tool_name":"Edit","tool_input":{"file_path":"x"}}""");
        var task = _ctrl.HookPreTool("a1", body);

        var deadline = DateTime.UtcNow.AddSeconds(1);
        while (DateTime.UtcNow < deadline
               && !(Snapshot().Any(e => e.EventType == "files_changed")
                    && Snapshot().Any(e => e.EventType == "permission_request")))
            await Task.Delay(10);

        var events = Snapshot();
        var filesIdx = events.FindIndex(e => e.EventType == "files_changed");
        var permIdx = events.FindIndex(e => e.EventType == "permission_request");
        Assert.True(filesIdx >= 0, "files_changed nebylo vysláno");
        Assert.True(permIdx >= 0, "permission_request nebylo vysláno");
        Assert.True(filesIdx < permIdx);

        var requestId = (string)events[permIdx].Data.GetType().GetProperty("requestId")!.GetValue(events[permIdx].Data)!;
        _manager.RespondPermission(requestId, true, null);

        var res = await task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.IsType<OkObjectResult>(res);
    }
}

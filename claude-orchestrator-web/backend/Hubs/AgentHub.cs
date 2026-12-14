using Microsoft.AspNetCore.SignalR;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Hubs;

public class AgentHub : Hub
{
    private readonly AgentManager _manager;

    public AgentHub(AgentManager manager)
    {
        _manager = manager;
    }

    public override async Task OnConnectedAsync()
    {
        // Send current agents state on connect
        var agents = _manager.ListAgents();
        await Clients.Caller.SendAsync("InitialState", agents);
        await base.OnConnectedAsync();
    }

    /// <summary>
    /// Keys typed into an agent's terminal. Sent over the hub instead of one POST
    /// /keystroke per key: SignalR runs one client's invocations one at a time
    /// (HubOptions.MaximumParallelInvocationsPerClient, default 1), so keys reach the PTY
    /// in the order they were typed, and they don't queue behind the browser's
    /// six-connections-per-host limit. Keep that option at 1: raising it can reorder keys.
    /// The client splits large pastes below the hub's 32 KB message limit.
    /// </summary>
    public async Task SendKeystroke(string agentId, string data)
    {
        try { await _manager.WriteInputAsync(agentId, data); }
        catch (KeyNotFoundException) { /* agent just exited: drop the keys, as the POST's 404 did */ }
    }
}

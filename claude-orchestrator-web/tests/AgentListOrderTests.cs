using ClaudeOrchestrator.Models;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class AgentListOrderTests
{
    [Fact]
    public void InCreationOrder_KeepsNewAgentLastAfterAnEarlierOneExited()
    {
        var t0 = new DateTime(2026, 10, 4, 8, 0, 0, DateTimeKind.Utc);
        var agents = new Dictionary<string, Agent>();
        foreach (var (name, i) in new[] { "A", "B", "C", "D" }.Select((n, i) => (n, i)))
            agents[name] = new Agent { Id = name, CreatedAt = t0.AddMinutes(i) };

        // B exits, then E spawns: Dictionary reuses B's freed slot, so plain
        // enumeration yields A, E, C, D — the sidebar order the client gets
        // in InitialState after a SignalR reconnect.
        agents.Remove("B");
        agents["E"] = new Agent { Id = "E", CreatedAt = t0.AddMinutes(10) };

        var ids = AgentManager.InCreationOrder(agents.Values).Select(a => a.Id);

        Assert.Equal(new[] { "A", "C", "D", "E" }, ids);
    }
}

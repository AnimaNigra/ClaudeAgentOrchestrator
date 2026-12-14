using ClaudeOrchestrator.Hubs;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class AgentHubTests
{
    // Keys can still be in flight for an agent that has just exited. The old POST
    // /keystroke answered 404 and the client ignored it; the hub must not turn that
    // into an error (the client would log it and a dictated prompt would show it).
    [Fact]
    public async Task SendKeystroke_ProAgentaKteryUzSkoncil_KlavesyTichoZahodi()
    {
        var hub = new AgentHub(new AgentManager());
        await hub.SendKeystroke("gone", "x");
    }
}

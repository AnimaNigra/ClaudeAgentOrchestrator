using ClaudeOrchestrator.Services;
using static ClaudeOrchestrator.Tests.OllamaTestHelpers;

namespace ClaudeOrchestrator.Tests;

/// <summary>What a PTY session adds when launching claude, and where the launch settings come from.</summary>
public class OllamaLaunchTests
{
    [Fact]
    public void OllamaLaunchFor_Claude_NicNepridava()
    {
        var (env, args) = PtySession.OllamaLaunchFor(null, new OllamaLaunch("http://h:1", 1000));

        Assert.Empty(env);
        Assert.Empty(args);
    }

    [Fact]
    public void OllamaLaunchFor_Model_PouzijeLaunch()
    {
        var (env, args) = PtySession.OllamaLaunchFor("m:cloud", new OllamaLaunch("http://h:1", 131072));

        Assert.Equal("http://h:1", env["ANTHROPIC_BASE_URL"]);
        Assert.Equal("131072", env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"]);
        Assert.Equal(["--model", "m:cloud"], args);
    }

    [Fact]
    public void OllamaLaunchFor_BezLaunch_VychoziUrl()
    {
        var (env, _) = PtySession.OllamaLaunchFor("m:cloud", null);

        Assert.Equal(OllamaEnv.DefaultBaseUrl, env["ANTHROPIC_BASE_URL"]);
    }

    [Fact]
    public async Task BuildOllamaLaunch_ModelNalezen_KontextZTags()
    {
        var ollama = MakeOllama(_ => Json(TagsWith("m:cloud", 262144)), "http://host:2");
        var manager = new AgentManager(ollama: ollama);

        var launch = await manager.BuildOllamaLaunchAsync("m:cloud");

        Assert.Equal(new OllamaLaunch("http://host:2", 262144), launch);
    }

    [Fact]
    public async Task BuildOllamaLaunch_ModelChybi_KontextNull()
    {
        var ollama = MakeOllama(_ => Json(TagsWith("jiny:cloud", 262144)), "http://host:2");
        var manager = new AgentManager(ollama: ollama);

        var launch = await manager.BuildOllamaLaunchAsync("m:cloud");

        Assert.Equal(new OllamaLaunch("http://host:2", null), launch);
    }

    [Fact]
    public async Task BuildOllamaLaunch_OllamaNebezi_KontextNull()
    {
        var ollama = MakeOllama(_ => throw new HttpRequestException("down"), "http://host:2");
        var manager = new AgentManager(ollama: ollama);

        var launch = await manager.BuildOllamaLaunchAsync("m:cloud");

        Assert.Equal(new OllamaLaunch("http://host:2", null), launch);
    }

    [Fact]
    public async Task BuildOllamaLaunch_BezSluzby_VychoziUrl()
    {
        var launch = await new AgentManager().BuildOllamaLaunchAsync("m:cloud");

        Assert.Equal(new OllamaLaunch(OllamaEnv.DefaultBaseUrl, null), launch);
    }
}

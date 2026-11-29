using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

/// <summary>
/// Environment and arguments for running <c>claude</c> against Ollama. The set mirrors what
/// <c>ollama launch claude</c> sets (ollama/cmd/launch/claude.go).
/// </summary>
public class OllamaEnvTests
{
    private const string Model = "glm-5.3-flash:cloud";
    private const string Url = "http://localhost:11434";

    [Fact]
    public void Build_ZakladniPromenne_PresneHodnoty()
    {
        var env = OllamaEnv.Build(Model, Url, null);

        var expected = new Dictionary<string, string>
        {
            ["ANTHROPIC_BASE_URL"] = Url,
            ["ANTHROPIC_API_KEY"] = "",
            ["ANTHROPIC_AUTH_TOKEN"] = "ollama",
            ["CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST"] = "1",
            ["CLAUDE_CODE_USE_BEDROCK"] = "",
            ["CLAUDE_CODE_USE_VERTEX"] = "",
            ["CLAUDE_CODE_USE_FOUNDRY"] = "",
            ["CLAUDE_CODE_USE_ANTHROPIC_AWS"] = "",
            ["CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD"] = "",
            ["CLAUDE_CODE_USE_MANTLE"] = "",
            ["CLAUDE_CODE_USE_GATEWAY"] = "",
            ["ENABLE_CLAUDEAI_MCP_SERVERS"] = "false",
            ["CLAUDE_CODE_ATTRIBUTION_HEADER"] = "0",
            ["CLAUDE_CODE_TOTAL_TOKENS_REMINDER"] = "off",
            ["DISABLE_ERROR_REPORTING"] = "1",
            ["DISABLE_FEEDBACK_COMMAND"] = "1",
            ["CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY"] = "1",
            ["CLAUDE_CODE_AUTO_MODE_SERVER"] = "0",
            ["ANTHROPIC_DEFAULT_OPUS_MODEL"] = Model,
            ["ANTHROPIC_DEFAULT_SONNET_MODEL"] = Model,
            ["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = Model,
            ["CLAUDE_CODE_SUBAGENT_MODEL"] = Model,
        };

        Assert.Equal(22, env.Count);
        Assert.Equal(expected.OrderBy(kv => kv.Key), env.OrderBy(kv => kv.Key));
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0L)]
    public void Build_BezDelkyKontextu_NenastaviKontext(long? contextLength)
    {
        var env = OllamaEnv.Build(Model, Url, contextLength);

        Assert.False(env.ContainsKey("CLAUDE_CODE_MAX_CONTEXT_TOKENS"));
        Assert.False(env.ContainsKey("CLAUDE_CODE_AUTO_COMPACT_WINDOW"));
        Assert.False(env.ContainsKey("CLAUDE_CODE_MAX_OUTPUT_TOKENS"));
    }

    [Fact]
    public void Build_Kontext1M_OrizneAutoCompact()
    {
        var env = OllamaEnv.Build(Model, Url, 1048576);

        Assert.Equal("1048576", env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"]);
        Assert.Equal("1000000", env["CLAUDE_CODE_AUTO_COMPACT_WINDOW"]);
        Assert.False(env.ContainsKey("CLAUDE_CODE_MAX_OUTPUT_TOKENS"));
    }

    [Fact]
    public void Build_Kontext128k_AutoCompactRovnaDelce()
    {
        var env = OllamaEnv.Build(Model, Url, 131072);

        Assert.Equal("131072", env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"]);
        Assert.Equal("131072", env["CLAUDE_CODE_AUTO_COMPACT_WINDOW"]);
    }

    [Fact]
    public void Build_KratkyKontext_JenMaxContext()
    {
        var env = OllamaEnv.Build(Model, Url, 65536);

        Assert.Equal("65536", env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"]);
        Assert.False(env.ContainsKey("CLAUDE_CODE_AUTO_COMPACT_WINDOW"));
    }

    [Fact]
    public void Args_VraciModelFlag()
    {
        Assert.Equal(["--model", "x:cloud"], OllamaEnv.Args("x:cloud"));
    }

    [Theory]
    [InlineData("glm-5.3-flash:cloud")]
    [InlineData("library/qwen3:30b")]
    [InlineData("deepseek-v4-pro:cloud")]
    public void IsValidModelName_PlatneJmeno_True(string model)
    {
        Assert.True(OllamaEnv.IsValidModelName(model));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("a b")]
    [InlineData("x\"y")]
    [InlineData("x&y")]
    [InlineData("-model")]
    [InlineData("x:cloud\n")]
    [InlineData("x:cloud\r")]
    public void IsValidModelName_NeplatneJmeno_False(string? model)
    {
        Assert.False(OllamaEnv.IsValidModelName(model));
    }

    [Fact]
    public void IsValidModelName_PrilisDlouhe_False()
    {
        Assert.True(OllamaEnv.IsValidModelName(new string('a', 200)));
        Assert.False(OllamaEnv.IsValidModelName(new string('a', 201)));
    }
}

using System.Text.RegularExpressions;

namespace ClaudeOrchestrator.Services;

/// <summary>Where an Ollama-backed agent connects and how much context its model has.</summary>
public record OllamaLaunch(string BaseUrl, long? ContextLength);

/// <summary>
/// Environment and arguments that make <c>claude</c> talk to Ollama instead of Anthropic.
/// The set mirrors what <c>ollama launch claude</c> sets (ollama/cmd/launch/claude.go,
/// checked 2026-11-29). Everything stays in the agent's process environment; nothing is
/// written to Claude settings files.
/// </summary>
public static partial class OllamaEnv
{
    public const string DefaultBaseUrl = "http://localhost:11434";

    // Same thresholds as ollama launch: Claude Code rejects an auto-compact window above 1M
    // and below 100k it is left to Claude Code's default.
    private const long AutoCompactMax = 1_000_000;
    private const long AutoCompactMin = 100_000;
    private const int MaxModelNameLength = 200;

    // \z, not $: in .NET `$` also matches before a trailing newline.
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._:/-]*\z")]
    private static partial Regex ModelNameRegex();

    public static IReadOnlyDictionary<string, string> Build(string model, string baseUrl, long? contextLength)
    {
        var env = new Dictionary<string, string>
        {
            // Keep provider routing scoped to this agent, even when Claude settings point
            // at a different endpoint or credentials.
            ["ANTHROPIC_BASE_URL"] = baseUrl,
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
            // Ollama has no server-side auto-mode checks; use Claude Code's client classifier.
            ["CLAUDE_CODE_AUTO_MODE_SERVER"] = "0",
            // Background tasks and subagents would otherwise call Claude models and fail.
            ["ANTHROPIC_DEFAULT_OPUS_MODEL"] = model,
            ["ANTHROPIC_DEFAULT_SONNET_MODEL"] = model,
            ["ANTHROPIC_DEFAULT_HAIKU_MODEL"] = model,
            ["CLAUDE_CODE_SUBAGENT_MODEL"] = model,
        };

        // CLAUDE_CODE_MAX_OUTPUT_TOKENS is not set: /api/tags carries no output limit and
        // Claude Code caps unknown models at 128k by itself.
        if (contextLength is > 0 and var length)
        {
            env["CLAUDE_CODE_MAX_CONTEXT_TOKENS"] = length.ToString();
            if (length >= AutoCompactMin)
                env["CLAUDE_CODE_AUTO_COMPACT_WINDOW"] = Math.Min(length, AutoCompactMax).ToString();
        }

        return env;
    }

    public static string[] Args(string model) => ["--model", model];

    /// <summary>
    /// The model name ends up on the PTY command line, so anything outside Ollama's naming
    /// (spaces, quotes, shell characters, a leading dash) is rejected.
    /// </summary>
    public static bool IsValidModelName(string? model) =>
        !string.IsNullOrEmpty(model)
        && model.Length <= MaxModelNameLength
        && ModelNameRegex().IsMatch(model);
}

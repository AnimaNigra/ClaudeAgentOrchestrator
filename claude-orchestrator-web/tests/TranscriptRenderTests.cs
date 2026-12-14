using System.Text;
using ClaudeOrchestrator.Models;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class TranscriptRenderTests
{
    private static readonly HistoryOptions Full = new();         // IncludeTools = true
    private static readonly HistoryOptions NoTools = new() { IncludeTools = false };

    private static RenderedTurns Render(IEnumerable<string> lines, string? afterUuid, HistoryOptions o)
        => Render(lines.Select(l => Encoding.UTF8.GetBytes(l)), afterUuid, o);

    private static RenderedTurns Render(IEnumerable<byte[]> lines, string? afterUuid, HistoryOptions o)
    {
        var r = new TranscriptTurnRenderer(afterUuid, o);
        foreach (var line in lines) r.AddLine(line);
        return r.Result();
    }

    // Realistic Claude Code transcript jsonl lines (one JSON object per line).
    private static readonly string UserLine =
        """{"type":"user","uuid":"u1","parentUuid":null,"sessionId":"s","message":{"role":"user","content":"oprav bug"}}""";
    private static readonly string AssistantText =
        """{"type":"assistant","uuid":"a1","parentUuid":"u1","message":{"role":"assistant","content":[{"type":"text","text":"Jasně, mrknu na to."}]}}""";
    private static readonly string AssistantTool =
        """{"type":"assistant","uuid":"a2","parentUuid":"a1","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"x.cs"}}]}}""";
    private static readonly string ToolResult =
        """{"type":"user","uuid":"r1","parentUuid":"a2","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"File edited"}]}}""";

    [Fact]
    public void RenderNewTurns_SkipsUserPrompt_RendersAssistantText()
    {
        var r = Render(new[] { UserLine, AssistantText }, null, Full);
        Assert.DoesNotContain("oprav bug", r.Markdown);          // user prompt skipped
        Assert.Contains("### 🤖 Claude", r.Markdown);
        Assert.Contains("Jasně, mrknu na to.", r.Markdown);
        Assert.Equal("a1", r.LastUuid);                          // marker reached the end
    }

    [Fact]
    public void RenderNewTurns_RespectsAfterUuid()
    {
        var r = Render(new[] { UserLine, AssistantText }, "u1", Full);
        Assert.Contains("Jasně", r.Markdown);
        Assert.Equal("a1", r.LastUuid);

        var none = Render(new[] { UserLine, AssistantText }, "a1", Full);
        Assert.Equal("", none.Markdown);
        Assert.Equal("a1", none.LastUuid);
    }

    [Fact]
    public void RenderNewTurns_RendersToolUseAndResult_WhenIncludeTools()
    {
        var r = Render(new[] { AssistantTool, ToolResult }, null, Full);
        Assert.Contains("🔧 **Edit**", r.Markdown);
        Assert.Contains("x.cs", r.Markdown);
        Assert.Contains("File edited", r.Markdown);
        Assert.Equal("r1", r.LastUuid);
    }

    [Fact]
    public void RenderNewTurns_OmitsTools_WhenDisabled()
    {
        var r = Render(new[] { AssistantTool, ToolResult }, null, NoTools);
        Assert.DoesNotContain("🔧", r.Markdown);
        Assert.DoesNotContain("File edited", r.Markdown);
        Assert.Equal("r1", r.LastUuid);                          // still advances marker
    }

    [Fact]
    public void RenderNewTurns_TruncatesLongToolResult()
    {
        var big = string.Join("\\n", Enumerable.Range(0, 50).Select(i => $"line{i}"));
        var line =
            $$$"""{"type":"user","uuid":"r2","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"{{{big}}}"}]}}""";
        var opts = new HistoryOptions { ToolResultMaxLines = 5 };
        var r = Render(new[] { line }, null, opts);
        Assert.Contains("line0", r.Markdown);
        Assert.DoesNotContain("line49", r.Markdown);
        Assert.Contains("(zkráceno)", r.Markdown);
    }

    [Fact]
    public void RenderNewTurns_IgnoresMalformedLines()
    {
        var r = Render(new[] { "{not json", "", AssistantText }, null, Full);
        Assert.Contains("Jasně", r.Markdown);
        Assert.Equal("a1", r.LastUuid);
    }

    [Fact]
    public void RenderNewTurns_MarkerUuidMentionedEarlier_IsNotMistakenForTheMarker()
    {
        // Claude Code writes summary lines that point at a message by uuid before it appears.
        var summary = """{"type":"summary","summary":"x","leafUuid":"a1"}""";
        var r = Render(new[] { summary, AssistantText, AssistantTool }, "a1", Full);
        Assert.DoesNotContain("Jasně", r.Markdown);
        Assert.Contains("🔧 **Edit**", r.Markdown);
        Assert.Equal("a2", r.LastUuid);
    }

    [Fact]
    public void RenderNewTurns_InvalidUtf8Line_IsSkipped_RestStillRenders()
    {
        var bad = Encoding.UTF8.GetBytes(
            """{"type":"assistant","uuid":"x1","message":{"role":"assistant","content":[{"type":"text","text":"zlé#"}]}}""");
        bad[Array.IndexOf(bad, (byte)'#')] = 0xFF;                  // not valid UTF-8 anywhere
        var r = Render(new[] { bad, Encoding.UTF8.GetBytes(AssistantText) }, null, Full);
        Assert.DoesNotContain("zlé", r.Markdown);
        Assert.Contains("Jasně", r.Markdown);
        Assert.Equal("a1", r.LastUuid);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("a0")]      // the bad line is a marker candidate: it names a0 as its parent
    public void RenderNewTurns_InvalidUtf8InUuid_IsSkipped_RestStillRenders(string? afterUuid)
    {
        var marker = """{"type":"assistant","uuid":"a0","message":{"role":"assistant","content":[]}}""";
        var bad = Encoding.UTF8.GetBytes(
            """{"type":"assistant","uuid":"x#","parentUuid":"a0","message":{"role":"assistant","content":[]}}""");
        bad[Array.IndexOf(bad, (byte)'#')] = 0xFF;
        var lines = afterUuid is null
            ? new[] { bad, Encoding.UTF8.GetBytes(AssistantText) }
            : new[] { bad, Encoding.UTF8.GetBytes(marker), Encoding.UTF8.GetBytes(AssistantText) };

        var r = Render(lines, afterUuid, Full);

        Assert.Contains("Jasně", r.Markdown);
        Assert.Equal("a1", r.LastUuid);
    }

    [Fact]
    public void RenderNewTurns_AfterUuidNotFound_RendersNothing_KeepsMarker()
    {
        var r = Render(new[] { AssistantText }, "nonexistent", Full);
        Assert.Equal("", r.Markdown);
        Assert.Equal("nonexistent", r.LastUuid);
    }
}

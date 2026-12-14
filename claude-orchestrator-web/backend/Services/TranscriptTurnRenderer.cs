using System.Text;
using System.Text.Json;
using ClaudeOrchestrator.Models;

namespace ClaudeOrchestrator.Services;

/// <summary>
/// Renders transcript jsonl lines, fed one at a time as UTF-8 bytes, into history markdown.
/// Lines up to and including the <c>afterUuid</c> marker are skipped; human prompt text is
/// skipped too (it is captured from the UserPromptSubmit hook instead).
/// </summary>
public sealed class TranscriptTurnRenderer
{
    private readonly HistoryOptions _options;
    private readonly string? _afterUuid;
    private readonly byte[]? _afterUuidNeedle;
    private readonly StringBuilder _sb = new();
    private bool _seenMarker;
    private string? _lastUuid;

    public TranscriptTurnRenderer(string? afterUuid, HistoryOptions options)
    {
        _options = options;
        _afterUuid = afterUuid;
        _seenMarker = afterUuid is null;
        _lastUuid = afterUuid;
        // A uuid needs no JSON escaping, so it appears in the line verbatim, quoted.
        if (afterUuid is not null && afterUuid.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_'))
            _afterUuidNeedle = Encoding.UTF8.GetBytes($"\"{afterUuid}\"");
    }

    /// <summary>The line is read during this call only; it is not kept.</summary>
    public void AddLine(ReadOnlyMemory<byte> utf8Line)
    {
        var mark = _sb.Length;
        try
        {
            if (_seenMarker) RenderLine(utf8Line);
            else SkipTowardsMarker(utf8Line);
        }
        catch (InvalidOperationException)
        {
            // Invalid UTF-8 inside a string, or a value of an unexpected kind. Skip just this
            // line: a throw here would leave the offset unmoved and stall the history for good.
            _sb.Length = mark;
        }
    }

    public RenderedTurns Result() => new(_sb.ToString(), _lastUuid);

    private void SkipTowardsMarker(ReadOnlyMemory<byte> utf8Line)
    {
        // Lines before the marker are searched, not parsed: on a transcript of gigabytes
        // that is the difference between scanning bytes and building a DOM for every line.
        if (_afterUuidNeedle is not null && utf8Line.Span.IndexOf(_afterUuidNeedle) < 0) return;
        using var candidate = TryParse(utf8Line);
        if (candidate is not null && TopLevelUuid(candidate.RootElement) == _afterUuid)
            _seenMarker = true;                                    // skip up to AND including marker
    }

    private void RenderLine(ReadOnlyMemory<byte> utf8Line)
    {
        using var doc = TryParse(utf8Line);
        if (doc is null) return;                                   // blank or malformed → ignore
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return;

        if (TopLevelUuid(root) is { } uuid) _lastUuid = uuid;      // advance high-water mark

        var type = root.TryGetProperty("type", out var t) ? t.GetString() : null;
        if (!root.TryGetProperty("message", out var msg) || msg.ValueKind != JsonValueKind.Object) return;
        if (!msg.TryGetProperty("content", out var content)) return;

        if (type == "assistant")
            RenderAssistantContent(content);
        else if (type == "user")
            RenderUserToolResults(content);
    }

    private static JsonDocument? TryParse(ReadOnlyMemory<byte> utf8Line)
    {
        try { return JsonDocument.Parse(utf8Line); }
        catch (JsonException) { return null; }
    }

    private static string? TopLevelUuid(JsonElement root)
        => root.ValueKind == JsonValueKind.Object
           && root.TryGetProperty("uuid", out var u) && u.ValueKind == JsonValueKind.String
            ? u.GetString() : null;

    private void RenderAssistantContent(JsonElement content)
    {
        if (content.ValueKind != JsonValueKind.Array) return;
        foreach (var block in content.EnumerateArray())
        {
            var bt = block.TryGetProperty("type", out var x) ? x.GetString() : null;
            if (bt == "text" && block.TryGetProperty("text", out var txt))
            {
                var s = txt.GetString();
                if (!string.IsNullOrWhiteSpace(s))
                    _sb.Append("\n### 🤖 Claude\n\n").Append(s!.TrimEnd()).Append('\n');
            }
            else if (bt == "tool_use" && _options.IncludeTools)
            {
                var name = block.TryGetProperty("name", out var n) ? n.GetString() : "tool";
                _sb.Append("\n> 🔧 **").Append(name).Append("**\n");
                if (block.TryGetProperty("input", out var input))
                    _sb.Append("\n```json\n").Append(input.ToString()).Append("\n```\n");
            }
        }
    }

    private void RenderUserToolResults(JsonElement content)
    {
        if (!_options.IncludeTools || content.ValueKind != JsonValueKind.Array) return;
        foreach (var block in content.EnumerateArray())
        {
            var bt = block.TryGetProperty("type", out var x) ? x.GetString() : null;
            if (bt != "tool_result") continue;
            var text = ExtractToolResultText(block);
            _sb.Append("\n```\n").Append(Truncate(text, _options.ToolResultMaxLines)).Append("\n```\n");
        }
    }

    private static string ExtractToolResultText(JsonElement block)
    {
        if (!block.TryGetProperty("content", out var c)) return "";
        if (c.ValueKind == JsonValueKind.String) return c.GetString() ?? "";
        if (c.ValueKind == JsonValueKind.Array)
        {
            var sb = new StringBuilder();
            foreach (var part in c.EnumerateArray())
                if (part.TryGetProperty("text", out var pt)) sb.Append(pt.GetString());
            return sb.ToString();
        }
        return c.ToString();
    }

    private static string Truncate(string text, int maxLines)
    {
        var lines = text.Replace("\r\n", "\n").Split('\n');
        if (lines.Length <= maxLines) return text.TrimEnd();
        return string.Join("\n", lines.Take(maxLines)) + "\n… (zkráceno)";
    }
}

public record RenderedTurns(string Markdown, string? LastUuid);

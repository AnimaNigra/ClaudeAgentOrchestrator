using System.Text.Json;

namespace ClaudeOrchestrator.Services;

public record OllamaModelInfo(string Name, long? ContextLength);

/// <summary><c>Available</c> is false when Ollama could not be reached or answered with an error.</summary>
public record OllamaModelsResult(bool Available, IReadOnlyList<OllamaModelInfo> Models);

/// <summary>
/// Talks to the local Ollama server. Only cloud models that support tools are offered:
/// local models are impractical for Claude Code here, and Claude Code cannot work without tools.
/// </summary>
public class OllamaService
{
    public const string HttpClientName = "ollama";

    private readonly IHttpClientFactory _httpFactory;

    public OllamaService(IHttpClientFactory httpFactory, IConfiguration config)
    {
        _httpFactory = httpFactory;
        var configured = config.GetValue<string>("Ollama:BaseUrl");
        BaseUrl = (string.IsNullOrWhiteSpace(configured) ? OllamaEnv.DefaultBaseUrl : configured.Trim()).TrimEnd('/');
    }

    public string BaseUrl { get; }

    public async Task<OllamaModelsResult> GetCloudModelsAsync(CancellationToken ct = default)
    {
        try
        {
            using var http = _httpFactory.CreateClient(HttpClientName);
            using var res = await http.GetAsync($"{BaseUrl}/api/tags", ct);
            if (!res.IsSuccessStatusCode) return new(false, []);
            var body = await res.Content.ReadAsStringAsync(ct);
            return new(true, ParseCloudModels(body));
        }
        catch (HttpRequestException) { return new(false, []); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { return new(false, []); } // timeout
        catch (JsonException) { return new(false, []); }
    }

    internal static IReadOnlyList<OllamaModelInfo> ParseCloudModels(string tagsJson)
    {
        using var doc = JsonDocument.Parse(tagsJson);
        if (!doc.RootElement.TryGetProperty("models", out var models) || models.ValueKind != JsonValueKind.Array)
            return [];

        var result = new List<OllamaModelInfo>();
        foreach (var m in models.EnumerateArray())
        {
            if (m.ValueKind != JsonValueKind.Object) continue;
            var name = StringOf(m, "name");
            if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(StringOf(m, "remote_host"))) continue;
            if (!HasCapability(m, "tools")) continue;
            result.Add(new OllamaModelInfo(name, ContextLengthOf(m)));
        }
        return result.OrderBy(m => m.Name, StringComparer.Ordinal).ToList();
    }

    private static string? StringOf(JsonElement obj, string prop) =>
        obj.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static bool HasCapability(JsonElement model, string capability) =>
        model.TryGetProperty("capabilities", out var caps)
        && caps.ValueKind == JsonValueKind.Array
        && caps.EnumerateArray().Any(c => c.ValueKind == JsonValueKind.String && c.GetString() == capability);

    private static long? ContextLengthOf(JsonElement model) =>
        model.TryGetProperty("details", out var details)
        && details.ValueKind == JsonValueKind.Object
        && details.TryGetProperty("context_length", out var len)
        && len.ValueKind == JsonValueKind.Number
        && len.TryGetInt64(out var value)
            ? value
            : null;
}

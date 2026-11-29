using System.Net;
using System.Text;
using ClaudeOrchestrator.Services;
using Microsoft.Extensions.Configuration;

namespace ClaudeOrchestrator.Tests;

/// <summary>An <see cref="OllamaService"/> whose HTTP calls are answered by a test function.</summary>
internal static class OllamaTestHelpers
{
    /// <param name="respond">Answers each request; may throw to simulate Ollama being down.</param>
    public static OllamaService MakeOllama(Func<HttpRequestMessage, HttpResponseMessage> respond, string? baseUrl = null)
    {
        var settings = new Dictionary<string, string?>();
        if (baseUrl != null) settings["Ollama:BaseUrl"] = baseUrl;
        var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        return new OllamaService(new StubFactory(respond), config);
    }

    public static HttpResponseMessage Json(string body, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    /// <summary>A /api/tags body with one cloud model that supports tools.</summary>
    public static string TagsWith(string name, long? contextLength) =>
        "{\"models\":[{\"name\":\"" + name + "\",\"remote_host\":\"https://ollama.com\","
        + "\"capabilities\":[\"completion\",\"tools\"],"
        + "\"details\":{\"context_length\":" + (contextLength?.ToString() ?? "null") + "}}]}";

    private sealed class StubFactory(Func<HttpRequestMessage, HttpResponseMessage> respond) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new StubHandler(respond));
    }

    private sealed class StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(respond(request));
    }
}

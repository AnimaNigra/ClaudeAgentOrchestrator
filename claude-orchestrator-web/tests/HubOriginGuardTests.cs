using System.Net;
using ClaudeOrchestrator.Hubs;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;

namespace ClaudeOrchestrator.Tests;

// Browsers don't apply CORS to WebSockets: any page the user has open could connect
// to ws://localhost:<port>/hubs/agents, read every agent's terminal and type into it
// (SendKeystroke). Only browser connections from the app's own origin may in.
public class HubOriginGuardTests
{
    [Theory]
    [InlineData(null, "localhost:5666")]                       // not a browser (node, curl)
    [InlineData("http://localhost:5666", "localhost:5666")]    // the app itself / installed PWA
    [InlineData("http://127.0.0.1:5666", "127.0.0.1:5666")]
    [InlineData("http://[::1]:5666", "[::1]:5666")]
    [InlineData("http://localhost:5180", "localhost:5180")]    // Vite dev server proxying /hubs
    public void PovoliAplikaciANebrowseroveKlienty(string? origin, string host)
        => Assert.True(HubOriginGuard.IsAllowed(origin, host));

    [Theory]
    [InlineData("https://evil.example", "localhost:5666")]      // any site the user visits
    [InlineData("http://localhost:3000", "localhost:5666")]     // another local web app
    [InlineData("http://evil.example:5666", "evil.example:5666")] // DNS rebinding to 127.0.0.1
    [InlineData("null", "localhost:5666")]                      // sandboxed iframe, file://
    [InlineData("not a url", "localhost:5666")]
    public void OdmitneCiziStranky(string origin, string host)
        => Assert.False(HubOriginGuard.IsAllowed(origin, host));

    [Fact]
    public async Task Middleware_CiziOriginNaHubDostane403_ApiAniVlastniOriginNeblokuje()
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        await using var app = builder.Build();
        app.UseHubOriginGuard();
        app.MapPost("/hubs/agents/negotiate", () => "hub");
        app.MapGet("/api/agents", () => "api");
        await app.StartAsync();
        var baseUrl = app.Services.GetRequiredService<IServer>()
            .Features.Get<IServerAddressesFeature>()!.Addresses.First();
        using var http = new HttpClient { BaseAddress = new Uri(baseUrl) };

        async Task<HttpStatusCode> Send(HttpMethod method, string path, string? origin)
        {
            using var req = new HttpRequestMessage(method, path);
            req.Headers.Host = "localhost:5666";
            if (origin is not null) req.Headers.Add("Origin", origin);
            using var res = await http.SendAsync(req);
            return res.StatusCode;
        }

        Assert.Equal(HttpStatusCode.Forbidden, await Send(HttpMethod.Post, "/hubs/agents/negotiate", "https://evil.example"));
        Assert.Equal(HttpStatusCode.OK, await Send(HttpMethod.Post, "/hubs/agents/negotiate", "http://localhost:5666"));
        Assert.Equal(HttpStatusCode.OK, await Send(HttpMethod.Post, "/hubs/agents/negotiate", null));
        Assert.Equal(HttpStatusCode.OK, await Send(HttpMethod.Get, "/api/agents", "https://evil.example"));
    }
}

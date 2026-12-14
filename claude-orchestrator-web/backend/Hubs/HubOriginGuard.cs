namespace ClaudeOrchestrator.Hubs;

/// <summary>
/// Lets only the app's own pages open the SignalR hubs. Browsers don't apply CORS to
/// WebSockets, so without this any site the user has open could connect to
/// ws://localhost:&lt;port&gt;/hubs/agents, read every agent's terminal and type into it
/// through <see cref="AgentHub.SendKeystroke"/>, i.e. run commands through the agents.
/// </summary>
public static class HubOriginGuard
{
    /// <param name="origin">The request's Origin header; browsers always send one on a
    /// WebSocket handshake and on the negotiate POST.</param>
    /// <param name="host">The request's Host header (authority).</param>
    public static bool IsAllowed(string? origin, string? host)
    {
        // No Origin: not a browser, so no web page is behind it. A local process could
        // reach the agents' PTYs without the hub anyway.
        if (string.IsNullOrEmpty(origin)) return true;

        // "null" (sandboxed iframe, file://) and garbage fail to parse.
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri)) return false;

        // A loopback name, not just the same authority: under DNS rebinding a hostile
        // name resolves to 127.0.0.1 and its Origin then matches its own Host header.
        if (!uri.IsLoopback) return false;

        // Same origin as the request: another local web app on a different port is
        // still someone else. Covers the Vite dev server too, whose proxy keeps the
        // browser's Host (localhost:5180) on the requests it forwards.
        return string.Equals(uri.Authority, host, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Answers 403 to hub requests (negotiate and the WebSocket handshake)
    /// from another origin. Register before the hubs are mapped.</summary>
    public static IApplicationBuilder UseHubOriginGuard(this IApplicationBuilder app)
        => app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/hubs", StringComparison.OrdinalIgnoreCase)
                && !IsAllowed(context.Request.Headers.Origin, context.Request.Host.Value))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                return;
            }
            await next();
        });
}

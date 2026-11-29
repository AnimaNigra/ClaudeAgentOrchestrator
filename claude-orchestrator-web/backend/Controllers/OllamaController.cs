using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaudeOrchestrator.Controllers;

[ApiController]
[Route("api/ollama")]
public class OllamaController : ControllerBase
{
    private readonly OllamaService _ollama;

    public OllamaController(OllamaService ollama)
    {
        _ollama = ollama;
    }

    /// <summary>Cloud models with tools that a new agent can run on. Never fails: Ollama down → available=false.</summary>
    [HttpGet("models")]
    public async Task<IActionResult> Models(CancellationToken ct = default) =>
        Ok(await _ollama.GetCloudModelsAsync(ct));
}

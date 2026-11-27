using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaudeOrchestrator.Controllers;

public record SaveFileRequest(string Path, string Content, long? ExpectedMtime, bool Force, bool HasBom, string Eol);

[ApiController]
[Route("api/agents/{id}/files")]
public class AgentFilesController(AgentManager agents, AgentFilesService files, GitFilesService git) : ControllerBase
{
    [HttpGet("info")]
    public Task<IActionResult> Info(string id) =>
        Run(id, info => Task.FromResult<IActionResult>(Ok(info)));

    [HttpGet("tree")]
    public Task<IActionResult> Tree(string id, [FromQuery] string? dir) =>
        Run(id, async info => Ok(await files.ListDirAsync(info, dir)));

    [HttpGet("status")]
    public Task<IActionResult> Status(string id) =>
        Run(id, async info =>
            Ok(new { files = info.IsGitRepo ? await git.GetStatusAsync(info.Root) : [] }));

    [HttpGet("content")]
    public Task<IActionResult> GetContent(string id, [FromQuery] string path) =>
        Run(id, info => Task.FromResult(OkOrNotFound(files.ReadFile(info, path))));

    [HttpGet("head")]
    public Task<IActionResult> GetHead(string id, [FromQuery] string path) =>
        Run(id, async info => OkOrNotFound(await files.ReadHeadAsync(info, path)));

    [HttpPut("content")]
    public Task<IActionResult> PutContent(string id, [FromBody] SaveFileRequest req) =>
        Run(id, info =>
        {
            var r = files.Save(info, req.Path, req.Content, req.ExpectedMtime, req.Force, req.HasBom, req.Eol);
            return Task.FromResult<IActionResult>(
                r.Conflict ? Conflict(new { currentMtime = r.Mtime }) : Ok(new { mtime = r.Mtime }));
        });

    private IActionResult OkOrNotFound(FileContent? c) =>
        c == null ? NotFound(new { error = "Soubor nenalezen." }) : Ok(c);

    /// <summary>Najde agenta, spočítá FilesInfo a převede výjimky služby na HTTP odpovědi (jediné místo mapování).</summary>
    private async Task<IActionResult> Run(string id, Func<FilesInfo, Task<IActionResult>> action)
    {
        var agent = agents.GetAgent(id);
        if (agent == null || string.IsNullOrEmpty(agent.Cwd))
            return NotFound(new { error = "Agent nebo jeho pracovní složka neexistuje." });
        try
        {
            var info = await files.GetInfoAsync(agent.Cwd);
            return await action(info);
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
        {
            return BadRequest(new { error = ex.Message });
        }
        catch (Exception ex) when (ex is DirectoryNotFoundException or FileNotFoundException)
        {
            return NotFound(new { error = ex.Message });
        }
        catch (UnauthorizedAccessException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { error = ex.Message });
        }
        catch (IOException ex)
        {
            return Conflict(new { error = ex.Message });
        }
    }
}

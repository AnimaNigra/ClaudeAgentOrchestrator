namespace ClaudeOrchestrator.Models;

public record AgentEvent(string AgentId, string EventType, object Data);

/// <param name="OllamaModel">Ollama model to run on; null = Claude, or on a resume the model the session started on.</param>
public record SpawnRequest(string Name, string? Cwd = null, string? ResumeSessionId = null, string? OllamaModel = null);

public record KeystrokeRequest(string Data);

public record ResizeRequest(int Cols, int Rows);

public record PermissionRespondRequest(bool Approved, string? Reason = null);

public record CreateTaskRequest(string Title, string? Description = null, string? Prompt = null);

public record UpdateTaskRequest(
    string Title,
    string? Description = null,
    string? Prompt = null,
    string? Status = null,
    string? AgentId = null,
    string? AgentName = null);

public record AssignTaskRequest(string AgentId);

public record UpdateHistoryRequest(string? Notes = null);

public record CreateWorktreeRequest(string Name, string Cwd, string? OllamaModel = null);

public record OpenFolderRequest(string Path);

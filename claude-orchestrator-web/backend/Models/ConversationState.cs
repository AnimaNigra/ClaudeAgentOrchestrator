namespace ClaudeOrchestrator.Models;

public class ConversationState
{
    public string AgentId { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Cwd { get; set; }
    public string? SessionId { get; set; }
    public string? TranscriptPath { get; set; }
    public string? LastMessageUuid { get; set; }
    /// <summary>
    /// Byte offset in <see cref="TranscriptPath"/> just past the last complete line already
    /// rendered. Null when unknown (state written by an older build, or a new transcript).
    /// </summary>
    public long? TranscriptOffset { get; set; }
    public int TurnCount { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

using System.Text;
using System.Text.Json;
using ClaudeOrchestrator.Models;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

// The allocation tests read a process-wide counter, so nothing may run alongside them.
[CollectionDefinition(nameof(AllocationSensitive), DisableParallelization = true)]
public class AllocationSensitive { }

/// <summary>
/// The Stop hook fires after every turn, and real transcripts reach gigabytes (pasted images
/// are stored inline as base64). Reading only what was appended since the previous Stop is
/// what keeps the orchestrator's memory flat.
/// </summary>
[Collection(nameof(AllocationSensitive))]
public class TranscriptIncrementalReadTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "tir-" + Guid.NewGuid().ToString("N"));
    public TranscriptIncrementalReadTests() => Directory.CreateDirectory(_dir);
    public void Dispose() { try { Directory.Delete(_dir, true); } catch { } }

    private ConversationHistoryService Svc() => new(_dir, new HistoryOptions());
    private static Agent A() => new() { Name = "Bob", Cwd = @"C:\proj" };
    private static string History(ConversationHistoryService s, Agent a)
        => File.ReadAllText(Path.Combine(s.ResolveAgentDir(a), "history.md"));

    private static string Assistant(string uuid, string text) =>
        $$$"""{"type":"assistant","uuid":"{{{uuid}}}","message":{"role":"assistant","content":[{"type":"text","text":"{{{text}}}"}]}}""";

    // A user line carrying a pasted image: the shape that makes real transcripts huge.
    private static string ImageLine(string uuid, int base64Chars) =>
        $$$"""{"type":"user","uuid":"{{{uuid}}}","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"{{{new string('A', base64Chars)}}}"}}]}}""";

    /// <summary>About 40 MB of image lines followed by one assistant text line.</summary>
    private string WriteBigTranscript(string tailUuid, string tailText)
    {
        var p = Path.Combine(_dir, "big.jsonl");
        using var w = new StreamWriter(p, false, new UTF8Encoding(false)) { NewLine = "\n" };
        for (var i = 0; i < 40; i++) w.WriteLine(ImageLine($"img{i}", 1_000_000));
        w.WriteLine(Assistant(tailUuid, tailText));
        return p;
    }

    private static async Task<long> AllocatedBy(Func<Task> action)
    {
        var before = GC.GetTotalAllocatedBytes(precise: true);
        await action();
        return GC.GetTotalAllocatedBytes(precise: true) - before;
    }

    [Fact]
    public async Task StopWithNothingNew_DoesNotReReadTheTranscript()
    {
        var svc = Svc();
        var a = A();
        var tp = WriteBigTranscript("a1", "hotovo");
        await svc.AppendAssistantTurnAsync(a, tp);

        var allocated = await AllocatedBy(() => svc.AppendAssistantTurnAsync(a, tp));

        Assert.True(allocated < 2_000_000,
            $"a Stop with nothing new allocated {allocated:N0} B for a {new FileInfo(tp).Length:N0} B transcript");
    }

    [Fact]
    public async Task FirstStopAfterUpgrade_FindsMarkerWithoutMaterializingTheTranscript()
    {
        var svc = Svc();
        var a = A();
        var tp = WriteBigTranscript("a1", "hotovo");
        File.AppendAllText(tp, Assistant("a2", "nové") + "\n");
        // State as an older build left it: a uuid high-water mark and no byte offset.
        File.WriteAllText(Path.Combine(svc.ResolveAgentDir(a), ".state.json"), JsonSerializer.Serialize(
            new ConversationState { AgentId = a.Id, Name = a.Name, Cwd = a.Cwd, TranscriptPath = tp, LastMessageUuid = "a1" }));

        var allocated = await AllocatedBy(() => svc.AppendAssistantTurnAsync(a, tp));

        var md = History(svc, a);
        Assert.Contains("nové", md);
        Assert.DoesNotContain("hotovo", md);
        var size = new FileInfo(tp).Length;
        Assert.True(allocated < size / 4,
            $"the first Stop after an upgrade allocated {allocated:N0} B for a {size:N0} B transcript");
    }

    [Fact]
    public async Task LineStillBeingWritten_IsRenderedOnceItIsComplete()
    {
        var svc = Svc();
        var a = A();
        var tp = Path.Combine(_dir, "t.jsonl");
        var second = Encoding.UTF8.GetBytes(Assistant("a2", "dokončeno") + "\n");
        var half = second.Length / 2;
        await using (var f = File.Create(tp))
        {
            f.Write(Encoding.UTF8.GetBytes(Assistant("a1", "hotovo") + "\n"));
            f.Write(second, 0, half);                 // Claude Code is mid-write
        }

        await svc.AppendAssistantTurnAsync(a, tp);
        Assert.DoesNotContain("dokončeno", History(svc, a));

        await using (var f = new FileStream(tp, FileMode.Append))
            f.Write(second, half, second.Length - half);
        await svc.AppendAssistantTurnAsync(a, tp);

        var md = History(svc, a);
        Assert.Single(md.Split("dokončeno").Skip(1));
        Assert.Single(md.Split("hotovo").Skip(1));
    }

    [Fact]
    public async Task TranscriptRewrittenShorter_KeepsRenderingNewTurns()
    {
        var svc = Svc();
        var a = A();
        var tp = Path.Combine(_dir, "t.jsonl");
        File.WriteAllText(tp, Assistant("a1", "první") + "\n" + Assistant("a2", "druhá") + "\n");
        await svc.AppendAssistantTurnAsync(a, tp);

        File.WriteAllText(tp, Assistant("b1", "jiná") + "\n");   // shorter than what was already read
        await svc.AppendAssistantTurnAsync(a, tp);
        File.AppendAllText(tp, Assistant("b2", "pokračování") + "\n");
        await svc.AppendAssistantTurnAsync(a, tp);

        Assert.Contains("pokračování", History(svc, a));
    }
}

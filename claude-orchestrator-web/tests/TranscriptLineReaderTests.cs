using System.Text;
using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class TranscriptLineReaderTests
{
    private static async Task<(List<string> Lines, long Consumed)> Read(byte[] data, int startAt = 0)
    {
        var lines = new List<string>();
        using var ms = new MemoryStream(data) { Position = startAt };
        var consumed = await TranscriptLineReader.ReadCompleteLinesAsync(
            ms, l => lines.Add(Encoding.UTF8.GetString(l.Span)));
        return (lines, consumed);
    }

    [Fact]
    public async Task SplitsOnLf_StripsCr_CountsTerminators()
    {
        var data = Encoding.UTF8.GetBytes("ab\r\nčd\n\nef\n");
        var (lines, consumed) = await Read(data);
        Assert.Equal(new[] { "ab", "čd", "", "ef" }, lines);
        Assert.Equal(data.Length, consumed);
    }

    [Fact]
    public async Task TrailingLineWithoutLf_IsNotHandedOver_NorConsumed()
    {
        var (lines, consumed) = await Read(Encoding.UTF8.GetBytes("hotovo\nrozepsa"));
        Assert.Equal(new[] { "hotovo" }, lines);
        Assert.Equal(7, consumed);
    }

    [Fact]
    public async Task StartsAtTheStreamPosition()
    {
        var (lines, consumed) = await Read(Encoding.UTF8.GetBytes("old\nnew\n"), startAt: 4);
        Assert.Equal(new[] { "new" }, lines);
        Assert.Equal(4, consumed);
    }

    [Fact]
    public async Task LineLongerThanTheBuffer_ArrivesWhole()
    {
        var huge = new string('A', 300_000);
        var (lines, _) = await Read(Encoding.UTF8.GetBytes($"x\n{huge}\ny\n"));
        Assert.Equal(new[] { "x", huge, "y" }, lines);
    }

    [Fact]
    public async Task LinesStraddlingBufferBoundaries_ArriveIntact()
    {
        var expected = Enumerable.Range(0, 20_000).Select(i => $"řádek {i} " + new string('z', i % 97)).ToList();
        var data = Encoding.UTF8.GetBytes(string.Join("\n", expected) + "\n");
        var (lines, consumed) = await Read(data);
        Assert.Equal(expected, lines);
        Assert.Equal(data.Length, consumed);
    }
}

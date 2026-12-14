namespace ClaudeOrchestrator.Services;

/// <summary>
/// Streams the lines of a JSONL transcript as raw UTF-8 bytes. Nothing is decoded to strings
/// and at most the longest single line is held in memory, so a multi-GB transcript costs a
/// buffer, not the whole file.
/// </summary>
public static class TranscriptLineReader
{
    private const int InitialBufferSize = 64 * 1024;

    /// <summary>
    /// Reads from the stream's current position and hands each complete ('\n'-terminated) line
    /// to <paramref name="onLine"/>, without its line terminator. The slice is only valid during
    /// the call. A trailing line with no '\n' is still being written: it is not handed over.
    /// </summary>
    /// <returns>Bytes consumed, up to and including the last '\n'.</returns>
    public static async Task<long> ReadCompleteLinesAsync(
        Stream stream, Action<ReadOnlyMemory<byte>> onLine, CancellationToken ct = default)
    {
        var buffer = new byte[InitialBufferSize];
        var start = 0;      // first byte of the line not yet handed over
        var end = 0;        // end of the valid data in buffer
        long consumed = 0;

        while (true)
        {
            if (end == buffer.Length)
            {
                if (start > 0)
                {
                    Buffer.BlockCopy(buffer, start, buffer, 0, end - start);
                    end -= start;
                    start = 0;
                }
                else Array.Resize(ref buffer, buffer.Length * 2);   // one line longer than the buffer
            }

            var read = await stream.ReadAsync(buffer.AsMemory(end), ct);
            if (read == 0) return consumed;

            var scanFrom = end;
            end += read;
            int nl;
            while ((nl = buffer.AsSpan(scanFrom, end - scanFrom).IndexOf((byte)'\n')) >= 0)
            {
                nl += scanFrom;
                var lineEnd = nl > start && buffer[nl - 1] == (byte)'\r' ? nl - 1 : nl;
                onLine(buffer.AsMemory(start, lineEnd - start));
                consumed += nl + 1 - start;
                start = scanFrom = nl + 1;
            }
        }
    }
}

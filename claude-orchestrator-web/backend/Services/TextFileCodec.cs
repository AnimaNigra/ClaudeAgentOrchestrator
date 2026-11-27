using System.Text;

namespace ClaudeOrchestrator.Services;

/// <summary>Výsledek dekódování textového souboru. <c>Eol</c> je "crlf" nebo "lf".</summary>
public sealed record DecodedText(string Content, bool HasBom, string Eol, bool IsBinary, bool ReadOnly);

/// <summary>
/// Dekóduje a kóduje textové soubory tak, aby se uložením nezměnil BOM ani konce řádků.
/// UTF-16 a nevalidní UTF-8 (cp1250) se otevřou jen pro čtení.
/// </summary>
public static class TextFileCodec
{
    public const int BinarySniffBytes = 8000;

    private static readonly UTF8Encoding StrictUtf8 = new(false, true);
    private static readonly UTF8Encoding Utf8NoBom = new(false);

    static TextFileCodec() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

    public static DecodedText Decode(byte[] bytes)
    {
        if (bytes.Length >= 2)
        {
            if (bytes[0] == 0xFF && bytes[1] == 0xFE)
                return Text(Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2), hasBom: true, readOnly: true);
            if (bytes[0] == 0xFE && bytes[1] == 0xFF)
                return Text(Encoding.BigEndianUnicode.GetString(bytes, 2, bytes.Length - 2), hasBom: true, readOnly: true);
        }

        if (Array.IndexOf(bytes, (byte)0, 0, Math.Min(bytes.Length, BinarySniffBytes)) >= 0)
            return new DecodedText("", false, "lf", IsBinary: true, ReadOnly: true);

        var hasBom = bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF;
        var offset = hasBom ? 3 : 0;
        try
        {
            return Text(StrictUtf8.GetString(bytes, offset, bytes.Length - offset), hasBom, readOnly: false);
        }
        catch (DecoderFallbackException)
        {
            return Text(Encoding.GetEncoding(1250).GetString(bytes), hasBom: false, readOnly: true);
        }
    }

    public static byte[] Encode(string content, bool hasBom, string eol)
    {
        var text = content.Replace("\r\n", "\n");
        if (eol == "crlf") text = text.Replace("\n", "\r\n");

        var body = Utf8NoBom.GetBytes(text);
        if (!hasBom) return body;

        var result = new byte[body.Length + 3];
        result[0] = 0xEF; result[1] = 0xBB; result[2] = 0xBF;
        body.CopyTo(result, 3);
        return result;
    }

    private static DecodedText Text(string content, bool hasBom, bool readOnly)
    {
        var nl = content.IndexOf('\n');
        var eol = nl > 0 && content[nl - 1] == '\r' ? "crlf" : "lf";
        return new DecodedText(content, hasBom, eol, IsBinary: false, ReadOnly: readOnly);
    }
}

using ClaudeOrchestrator.Services;

namespace ClaudeOrchestrator.Tests;

public class TextFileCodecTests
{
    [Fact]
    public void Decode_Utf8BezBom()
    {
        var d = TextFileCodec.Decode("a\nb"u8.ToArray());
        Assert.Equal("a\nb", d.Content);
        Assert.False(d.HasBom);
        Assert.Equal("lf", d.Eol);
        Assert.False(d.ReadOnly);
    }

    [Fact]
    public void Decode_BomACrlf()
    {
        var d = TextFileCodec.Decode([0xEF, 0xBB, 0xBF, .. "x\r\ny"u8.ToArray()]);
        Assert.True(d.HasBom);
        Assert.Equal("crlf", d.Eol);
        Assert.Equal("x\r\ny", d.Content);
    }

    [Fact]
    public void Decode_NulovyBajt_JeBinarka()
        => Assert.True(TextFileCodec.Decode([0x41, 0x00, 0x42]).IsBinary);

    [Fact]
    public void Decode_Windows1250_JeReadOnlySDiakritikou()
    {
        var bytes = new byte[] { 0x9E, 0x6C, 0x75, 0x9D }; // "žluť" v cp1250
        var d = TextFileCodec.Decode(bytes);
        Assert.True(d.ReadOnly);
        Assert.Equal("žluť", d.Content);
    }

    [Fact]
    public void Decode_Utf16Bom_JeReadOnlyANeniBinarka()
    {
        var d = TextFileCodec.Decode([0xFF, 0xFE, .. "ahoj"u8.ToArray().SelectMany(b => new byte[] { b, 0 })]);
        Assert.False(d.IsBinary);
        Assert.True(d.ReadOnly);
        Assert.Equal("ahoj", d.Content);
    }

    [Fact]
    public void Encode_NormalizujeNaCrlfAVraciBom()
    {
        var bytes = TextFileCodec.Encode("a\nb\r\nc", hasBom: true, eol: "crlf");
        byte[] expected = [0xEF, 0xBB, 0xBF, .. "a\r\nb\r\nc"u8.ToArray()];
        Assert.Equal(expected, bytes);
    }

    [Fact]
    public void Encode_NormalizujeNaLf()
        => Assert.Equal("a\nb"u8.ToArray(), TextFileCodec.Encode("a\r\nb", false, "lf"));

    [Fact]
    public void RoundTrip_ZachovaBajty()
    {
        byte[] orig = [0xEF, 0xBB, 0xBF, .. "řádek\r\ndruhý\r\n"u8.ToArray()];
        var d = TextFileCodec.Decode(orig);
        Assert.Equal(orig, TextFileCodec.Encode(d.Content, d.HasBom, d.Eol));
    }
}

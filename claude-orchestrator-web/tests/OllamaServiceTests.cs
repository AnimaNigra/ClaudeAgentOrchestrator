using System.Net;
using System.Text.Json;
using ClaudeOrchestrator.Controllers;
using ClaudeOrchestrator.Services;
using Microsoft.AspNetCore.Mvc;
using static ClaudeOrchestrator.Tests.OllamaTestHelpers;

namespace ClaudeOrchestrator.Tests;

public class OllamaServiceTests
{
    private const string ThreeModels = """
        {"models":[
          {"name":"beam:cloud","remote_host":"https://ollama.com","capabilities":["completion","tools"],
           "details":{"context_length":1048576}},
          {"name":"vision:cloud","remote_host":"https://ollama.com","capabilities":["completion","vision"],
           "details":{"context_length":262144}},
          {"name":"gemma4:31b-it-qat","capabilities":["completion","tools"],
           "details":{"context_length":262144}}
        ]}
        """;

    [Fact]
    public void ParseCloudModels_JenCloudSNastroji()
    {
        var models = OllamaService.ParseCloudModels(ThreeModels);

        Assert.Equal([new OllamaModelInfo("beam:cloud", 1048576)], models);
    }

    [Fact]
    public void ParseCloudModels_BezContextLength_JeNull()
    {
        var json = """
            {"models":[{"name":"a:cloud","remote_host":"https://ollama.com","capabilities":["tools"]},
                       {"name":"b:cloud","remote_host":"https://ollama.com","capabilities":["tools"],"details":{}}]}
            """;

        var models = OllamaService.ParseCloudModels(json);

        Assert.Equal([new OllamaModelInfo("a:cloud", null), new OllamaModelInfo("b:cloud", null)], models);
    }

    [Fact]
    public void ParseCloudModels_SeradiPodleJmena()
    {
        var json = """
            {"models":[{"name":"z:cloud","remote_host":"h","capabilities":["tools"]},
                       {"name":"a:cloud","remote_host":"h","capabilities":["tools"]}]}
            """;

        var names = OllamaService.ParseCloudModels(json).Select(m => m.Name);

        Assert.Equal(["a:cloud", "z:cloud"], names);
    }

    [Fact]
    public async Task GetCloudModels_VolaApiTagsNaBaseUrl()
    {
        Uri? called = null;
        var svc = MakeOllama(req => { called = req.RequestUri; return Json(ThreeModels); });

        var result = await svc.GetCloudModelsAsync();

        Assert.Equal("http://localhost:11434/api/tags", called?.ToString());
        Assert.True(result.Available);
        Assert.Equal("beam:cloud", Assert.Single(result.Models).Name);
    }

    [Fact]
    public async Task GetCloudModels_BaseUrlZKonfigurace_BezKoncoveLomitka()
    {
        Uri? called = null;
        var svc = MakeOllama(req => { called = req.RequestUri; return Json(ThreeModels); }, "http://host:1/");

        await svc.GetCloudModelsAsync();

        Assert.Equal("http://host:1", svc.BaseUrl);
        Assert.Equal("http://host:1/api/tags", called?.ToString());
    }

    [Fact]
    public async Task GetCloudModels_OllamaNebezi_NedostupnaPrazdna()
    {
        var svc = MakeOllama(_ => throw new HttpRequestException("connection refused"));

        var result = await svc.GetCloudModelsAsync();

        Assert.False(result.Available);
        Assert.Empty(result.Models);
    }

    [Fact]
    public async Task GetCloudModels_Timeout_Nedostupna()
    {
        var svc = MakeOllama(_ => throw new TaskCanceledException("timeout"));

        var result = await svc.GetCloudModelsAsync();

        Assert.False(result.Available);
    }

    [Fact]
    public async Task GetCloudModels_Chyba500_Nedostupna()
    {
        var svc = MakeOllama(_ => Json("{}", HttpStatusCode.InternalServerError));

        var result = await svc.GetCloudModelsAsync();

        Assert.False(result.Available);
        Assert.Empty(result.Models);
    }

    [Fact]
    public async Task GetCloudModels_SpatnyJson_Nedostupna()
    {
        var svc = MakeOllama(_ => Json("nejson"));

        var result = await svc.GetCloudModelsAsync();

        Assert.False(result.Available);
        Assert.Empty(result.Models);
    }

    [Fact]
    public async Task Controller_Models_VraciTvar()
    {
        var ctrl = new OllamaController(MakeOllama(_ => Json(ThreeModels)));

        var ok = Assert.IsType<OkObjectResult>(await ctrl.Models());
        var json = JsonSerializer.SerializeToElement(ok.Value, new JsonSerializerOptions(JsonSerializerDefaults.Web));

        Assert.True(json.GetProperty("available").GetBoolean());
        var model = json.GetProperty("models")[0];
        Assert.Equal("beam:cloud", model.GetProperty("name").GetString());
        Assert.Equal(1048576, model.GetProperty("contextLength").GetInt64());
    }
}

using System.Net.Http.Headers;
using System.Text.Json;
using FinoraAI.Api.Models;

namespace FinoraAI.Api.Services;

public sealed class InvoiceExtractorClient
{
	private readonly HttpClient _httpClient;

	public InvoiceExtractorClient(HttpClient httpClient)
	{
		_httpClient = httpClient;
	}

	public async Task<ExtractedInvoiceDto> ExtractAsync(
		IFormFile file,
		bool useGemini = false,
		CancellationToken ct = default)
	{
		using var content = new MultipartFormDataContent();
		await using var stream = file.OpenReadStream();
		using var streamContent = new StreamContent(stream);
		streamContent.Headers.ContentType = new MediaTypeHeaderValue(
			string.IsNullOrWhiteSpace(file.ContentType) ? "application/pdf" : file.ContentType);

		content.Add(streamContent, "file", file.FileName);
		content.Add(new StringContent(useGemini ? "gemini" : "ollama"), "provider");

		var response = await _httpClient.PostAsync("/extract-invoice", content, ct);
		response.EnsureSuccessStatusCode();

		var json = await response.Content.ReadAsStringAsync(ct);
		var result = JsonSerializer.Deserialize<ExtractedInvoiceDto>(json);
		return result ?? throw new InvalidOperationException("AI servisinden boş yanıt döndü.");
	}
}
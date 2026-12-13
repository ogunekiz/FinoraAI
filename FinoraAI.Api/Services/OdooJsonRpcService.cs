using System.Net.Http.Json;
using System.Text.Json;
using FinoraAI.Api.Models;

namespace FinoraAI.Api.Services;

public sealed class OdooJsonRpcService
{
	private readonly HttpClient _httpClient;
	private readonly string _db;
	private readonly string _username;
	private readonly string _password;

	public OdooJsonRpcService(HttpClient httpClient, IConfiguration configuration)
	{
		_httpClient = httpClient;
		_db = configuration["Odoo:Database"] ?? "odoo_tr_db";
		_username = configuration["Odoo:Username"] ?? "admin";
		_password = configuration["Odoo:Password"] ?? "admin";
	}

	public async Task<int> AuthenticateAsync(CancellationToken ct = default)
	{
		var payload = new
		{
			jsonrpc = "2.0",
			method = "call",
			@params = new
			{
				service = "common",
				method = "login",
				args = new object[] { _db, _username, _password }
			},
			id = 1
		};

		var resp = await _httpClient.PostAsJsonAsync("/jsonrpc", payload, ct);
		resp.EnsureSuccessStatusCode();
		var doc = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
		return doc.GetProperty("result").GetInt32();
	}

	public async Task<int> CreateDraftVendorBillAsync(ExtractedInvoiceDto invoice, CancellationToken ct = default)
	{
		var uid = await AuthenticateAsync(ct);

		var partnerId = await FindOrCreatePartnerAsync(uid, invoice, ct);
		var currencyId = await ResolveCurrencyIdAsync(uid, invoice.Currency, ct);

		var invoiceLines = invoice.Lines.Select(l => new object[]
		{
			0,
			0,
			new Dictionary<string, object>
			{
				["name"] = string.IsNullOrWhiteSpace(l.Description) ? "Fatura Kalemi" : l.Description,
				["quantity"] = l.Quantity > 0 ? l.Quantity : 1m,
				["price_unit"] = l.UnitPrice > 0 ? l.UnitPrice : l.LineTotal
			}
		}).ToArray();

		var moveVals = new Dictionary<string, object>
		{
			["move_type"] = "in_invoice",
			["partner_id"] = partnerId,
			["ref"] = !string.IsNullOrWhiteSpace(invoice.InvoiceNumber)
				? invoice.InvoiceNumber!
				: (!string.IsNullOrWhiteSpace(invoice.Ettn) ? invoice.Ettn! : "AI-FATURA"),
			["invoice_date"] = string.IsNullOrWhiteSpace(invoice.InvoiceDate)
				? DateTime.UtcNow.ToString("yyyy-MM-dd")
				: invoice.InvoiceDate!,
			["invoice_line_ids"] = invoiceLines
		};

		if (currencyId.HasValue)
		{
			moveVals["currency_id"] = currencyId.Value;
		}

		var createPayload = new
		{
			jsonrpc = "2.0",
			method = "call",
			@params = new
			{
				service = "object",
				method = "execute_kw",
				args = new object[] { _db, uid, _password, "account.move", "create", new object[] { moveVals } }
			},
			id = 2
		};

		var resp = await _httpClient.PostAsJsonAsync("/jsonrpc", createPayload, ct);
		resp.EnsureSuccessStatusCode();
		var doc = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
		return doc.GetProperty("result").GetInt32();
	}

	private async Task<int> FindOrCreatePartnerAsync(int uid, ExtractedInvoiceDto invoice, CancellationToken ct)
	{
		var partnerName = string.IsNullOrWhiteSpace(invoice.SupplierName)
			? "Bilinmeyen Tedarikçi"
			: invoice.SupplierName!.Trim();

		var domain = !string.IsNullOrWhiteSpace(invoice.SupplierVknTckn)
			? new object[] { new object[] { "vat", "ilike", invoice.SupplierVknTckn!.Trim() } }
			: new object[] { new object[] { "name", "=", partnerName } };

		var searchPayload = new
		{
			jsonrpc = "2.0",
			method = "call",
			@params = new
			{
				service = "object",
				method = "execute_kw",
				args = new object[] { _db, uid, _password, "res.partner", "search", new object[] { domain } }
			},
			id = 3
		};

		var searchResp = await _httpClient.PostAsJsonAsync("/jsonrpc", searchPayload, ct);
		searchResp.EnsureSuccessStatusCode();
		var searchDoc = await searchResp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
		var ids = searchDoc.GetProperty("result").EnumerateArray().ToList();

		if (ids.Count > 0)
			return ids[0].GetInt32();

		var partnerVals = new Dictionary<string, object>
		{
			["name"] = partnerName,
			["vat"] = invoice.SupplierVknTckn ?? string.Empty,
			["supplier_rank"] = 1
		};

		var createPartnerPayload = new
		{
			jsonrpc = "2.0",
			method = "call",
			@params = new
			{
				service = "object",
				method = "execute_kw",
				args = new object[] { _db, uid, _password, "res.partner", "create", new object[] { partnerVals } }
			},
			id = 4
		};

		var createResp = await _httpClient.PostAsJsonAsync("/jsonrpc", createPartnerPayload, ct);
		createResp.EnsureSuccessStatusCode();
		var createDoc = await createResp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
		return createDoc.GetProperty("result").GetInt32();
	}

	private async Task<int?> ResolveCurrencyIdAsync(int uid, string? currencyCode, CancellationToken ct)
	{
		var normalized = (currencyCode ?? "TRY").Trim().ToUpperInvariant();
		if (normalized is "TL" or "YTL")
		{
			normalized = "TRY";
		}

		var domain = new object[] { new object[] { "name", "=", normalized } };
		var records = await SearchReadAsync(uid, "res.currency", domain, new[] { "id", "name", "active" }, ct);

		foreach (var item in records)
		{
			if (item.TryGetProperty("id", out var idProp) && idProp.ValueKind == JsonValueKind.Number)
			{
				return idProp.GetInt32();
			}
		}

		return null;
	}

	private async Task<List<JsonElement>> SearchReadAsync(
		int uid,
		string model,
		object[] domain,
		string[] fields,
		CancellationToken ct)
	{
		var payload = new
		{
			jsonrpc = "2.0",
			method = "call",
			@params = new
			{
				service = "object",
				method = "execute_kw",
				args = new object[]
				{
					_db,
					uid,
					_password,
					model,
					"search_read",
					new object[] { domain },
					new { fields }
				}
			},
			id = 5
		};

		var resp = await _httpClient.PostAsJsonAsync("/jsonrpc", payload, ct);
		resp.EnsureSuccessStatusCode();
		var doc = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);

		if (doc.TryGetProperty("error", out var errorProp) && errorProp.ValueKind != JsonValueKind.Null)
		{
			throw new InvalidOperationException($"Odoo search_read hatası ({model}): {errorProp}");
		}

		var result = new List<JsonElement>();
		if (doc.TryGetProperty("result", out var resultProp) && resultProp.ValueKind == JsonValueKind.Array)
		{
			foreach (var el in resultProp.EnumerateArray())
			{
				result.Add(el);
			}
		}

		return result;
	}
}
using System.Text.Json.Serialization;

namespace FinoraAI.Api.Models;

public sealed class InvoiceLineDto
{
	[JsonPropertyName("description")]
	public string Description { get; set; } = string.Empty;

	[JsonPropertyName("quantity")]
	public decimal Quantity { get; set; } = 1m;

	[JsonPropertyName("unit_price")]
	public decimal UnitPrice { get; set; }

	[JsonPropertyName("vat_rate")]
	public decimal VatRate { get; set; } = 20m;

	[JsonPropertyName("line_total")]
	public decimal LineTotal { get; set; }

	[JsonPropertyName("suggested_tdhp_code")]
	public string SuggestedTdhdCode { get; set; } = "770010";

	[JsonPropertyName("is_kkeg_candidate")]
	public bool IsKkegCandidate { get; set; }
}

public sealed class ExtractedInvoiceDto
{
	[JsonPropertyName("ettn")]
	public string? Ettn { get; set; }

	[JsonPropertyName("invoice_number")]
	public string? InvoiceNumber { get; set; }

	[JsonPropertyName("invoice_date")]
	public string? InvoiceDate { get; set; }

	[JsonPropertyName("supplier_name")]
	public string? SupplierName { get; set; }

	[JsonPropertyName("supplier_vkn_tckn")]
	public string? SupplierVknTckn { get; set; }

	[JsonPropertyName("currency")]
	public string Currency { get; set; } = "TRY";

	[JsonPropertyName("subtotal")]
	public decimal Subtotal { get; set; }

	[JsonPropertyName("vat_total")]
	public decimal VatTotal { get; set; }

	[JsonPropertyName("grand_total")]
	public decimal GrandTotal { get; set; }

	[JsonPropertyName("lines")]
	public List<InvoiceLineDto> Lines { get; set; } = new();
}

public sealed class ExportInvoiceRequest
{
	public int? LocalInvoiceId { get; set; }
	public ExtractedInvoiceDto Invoice { get; set; } = new();
}

public sealed class ProcessInvoiceResponse
{
	public int LocalInvoiceId { get; set; }
	public bool IsDuplicate { get; set; }
	public bool IsVknTcknValid { get; set; }
	public List<string> Warnings { get; set; } = new();
	public ExtractedInvoiceDto Invoice { get; set; } = new();
	public int? OdooMoveId { get; set; }
	public string Status { get; set; } = "Draft";
	public string? OriginalFileName { get; set; }
}

public sealed class ExportedInvoiceListItemDto
{
	public int Id { get; set; }
	public int? OdooMoveId { get; set; }
	public string? SupplierName { get; set; }
	public string? SupplierVknTckn { get; set; }
	public string? InvoiceNumber { get; set; }
	public string? Ettn { get; set; }
	public string? InvoiceDate { get; set; }
	public string Currency { get; set; } = "TRY";
	public decimal Subtotal { get; set; }
	public decimal VatTotal { get; set; }
	public decimal GrandTotal { get; set; }
	public string Status { get; set; } = "ExportedToOdoo";
	public string? OriginalFileName { get; set; }
	public bool HasFile { get; set; }
	public DateTime CreatedAtUtc { get; set; }
}
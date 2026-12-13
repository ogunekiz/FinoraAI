using System.Text.RegularExpressions;
using FinoraAI.Api.Models;

namespace FinoraAI.Api.Services;

public sealed class AccountingRuleValidator
{
	public bool IsValidVknOrTckn(string? value)
	{
		if (string.IsNullOrWhiteSpace(value))
			return false;

		var digits = Regex.Replace(value.Trim(), @"\D", "");
		return digits.Length is 10 or 11;
	}

	public List<string> ValidateInvoice(ExtractedInvoiceDto invoice)
	{
		var warnings = new List<string>();

		if (string.IsNullOrWhiteSpace(invoice.Ettn))
			warnings.Add("ETTN (UUID) bilgisi okunamadı; mükerrerlik kontrolü VKN + Fatura No ile sınırlandı.");

		if (!IsValidVknOrTckn(invoice.SupplierVknTckn))
			warnings.Add("Tedarikçi VKN/TCKN 10 veya 11 haneli geçerli formatta görünmüyor.");

		var calculatedSubtotal = invoice.Lines.Sum(l => l.LineTotal > 0 ? l.LineTotal : l.Quantity * l.UnitPrice);
		if (invoice.Subtotal > 0 && calculatedSubtotal > 0 && Math.Abs(invoice.Subtotal - calculatedSubtotal) > 0.05m)
			warnings.Add($"Ara toplam uyuşmazlığı: Fatura ({invoice.Subtotal:F2}) vs Kalemler ({calculatedSubtotal:F2}).");

		foreach (var line in invoice.Lines)
		{
			if (line.IsKkegCandidate || line.SuggestedTdhdCode == "770020")
				warnings.Add($"Kalem '{line.Description}' taşıt/KKEG adayı olarak işaretlendi; KKEG ayrımı kontrol edilmelidir.");
		}

		return warnings;
	}
}
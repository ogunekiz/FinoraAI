using FinoraAI.Api.Models;
using FinoraAI.Api.Services;
using Microsoft.AspNetCore.Mvc;
using System.Security.Cryptography;

namespace FinoraAI.Api.Controllers;

[ApiController]
[Route("api/[controller]")]
public sealed class InvoicesController : ControllerBase
{
	private readonly InvoiceExtractorClient _extractorClient;
	private readonly AccountingRuleValidator _validator;
	private readonly PostgresInvoiceRepository _repository;
	private readonly OdooJsonRpcService _odooService;
	private readonly IWebHostEnvironment _env;

	public InvoicesController(
		InvoiceExtractorClient extractorClient,
		AccountingRuleValidator validator,
		PostgresInvoiceRepository repository,
		OdooJsonRpcService odooService,
		IWebHostEnvironment env)
	{
		_extractorClient = extractorClient;
		_validator = validator;
		_repository = repository;
		_odooService = odooService;
		_env = env;
	}

	[HttpPost("analyze")]
	[Consumes("multipart/form-data")]
	public async Task<ActionResult<ProcessInvoiceResponse>> Analyze(
		[FromForm] IFormFile file,
		[FromForm] bool useGemini = false,
		CancellationToken ct = default)
	{
		if (file is null || file.Length == 0)
			return BadRequest("Fatura dosyası zorunludur.");

		await _repository.EnsureSchemaAsync(ct);

		await using var ms = new MemoryStream();
		await file.CopyToAsync(ms, ct);
		var fileBytes = ms.ToArray();

		var sha256 = Convert.ToHexString(SHA256.HashData(fileBytes)).ToLowerInvariant();
		var storedPath = await SaveInvoiceFileToDiskAsync(file.FileName, fileBytes, ct);
		var contentType = string.IsNullOrWhiteSpace(file.ContentType)
			? "application/pdf"
			: file.ContentType;

		var extracted = await _extractorClient.ExtractAsync(file, useGemini, ct);
		var duplicateId = await _repository.FindDuplicateIdAsync(extracted, ct);
		var warnings = _validator.ValidateInvoice(extracted);
		var isVknValid = _validator.IsValidVknOrTckn(extracted.SupplierVknTckn);

		var isDuplicate = duplicateId.HasValue;
		var localId = duplicateId ?? await _repository.InsertInvoiceAsync(
			extracted,
			status: "Analyzed",
			originalFileName: file.FileName,
			fileStoragePath: storedPath,
			fileContentType: contentType,
			fileSha256: sha256,
			ct: ct);

		if (isDuplicate)
		{
			warnings.Add($"Bu fatura sistemde zaten kayıtlı (Yerel Kayıt #{localId}). Yalnızca görüntüleme modundadır.");
		}

		return Ok(new ProcessInvoiceResponse
		{
			LocalInvoiceId = localId,
			IsDuplicate = isDuplicate,
			IsVknTcknValid = isVknValid,
			Warnings = warnings,
			Invoice = extracted,
			OdooMoveId = null,
			Status = "Analyzed",
			OriginalFileName = file.FileName
		});
	}

	[HttpPost("export-to-odoo")]
	public async Task<ActionResult<ProcessInvoiceResponse>> ExportToOdoo(
		[FromBody] ExportInvoiceRequest request,
		CancellationToken ct = default)
	{
		if (request?.Invoice is null)
			return BadRequest("Aktarılacak fatura verisi zorunludur.");

		await _repository.EnsureSchemaAsync(ct);

		var invoice = request.Invoice;
		var warnings = _validator.ValidateInvoice(invoice);
		var isVknValid = _validator.IsValidVknOrTckn(invoice.SupplierVknTckn);

		var localId = request.LocalInvoiceId is > 0
			? request.LocalInvoiceId.Value
			: await _repository.InsertInvoiceAsync(invoice, "Analyzed", null, null, null, null, ct);

		var odooMoveId = await _odooService.CreateDraftVendorBillAsync(invoice, ct);
		await _repository.UpdateOdooExportAsync(localId, odooMoveId, invoice, ct);

		return Ok(new ProcessInvoiceResponse
		{
			LocalInvoiceId = localId,
			IsDuplicate = false,
			IsVknTcknValid = isVknValid,
			Warnings = warnings,
			Invoice = invoice,
			OdooMoveId = odooMoveId,
			Status = "ExportedToOdoo"
		});
	}

	[HttpGet("exported")]
	public async Task<ActionResult<List<ExportedInvoiceListItemDto>>> GetExportedInvoices(
		CancellationToken ct = default)
	{
		await _repository.EnsureSchemaAsync(ct);
		var list = await _repository.GetExportedInvoicesAsync(ct);
		return Ok(list);
	}

	[HttpGet("{id:int}/file")]
	public async Task<IActionResult> GetInvoiceFile(int id, CancellationToken ct = default)
	{
		await _repository.EnsureSchemaAsync(ct);
		var fileRecord = await _repository.GetInvoiceFileInfoAsync(id, ct);

		if (fileRecord is null || string.IsNullOrWhiteSpace(fileRecord.Value.StoragePath))
			return NotFound("Bu faturaya ait kayıtlı dosya bulunamadı.");

		var fullPath = Path.IsPathRooted(fileRecord.Value.StoragePath)
			? fileRecord.Value.StoragePath
			: Path.Combine(_env.ContentRootPath, fileRecord.Value.StoragePath);

		if (!System.IO.File.Exists(fullPath))
			return NotFound("Dosya diskte bulunamadı.");

		var bytes = await System.IO.File.ReadAllBytesAsync(fullPath, ct);
		var contentType = string.IsNullOrWhiteSpace(fileRecord.Value.ContentType)
			? "application/pdf"
			: fileRecord.Value.ContentType;
		var downloadName = string.IsNullOrWhiteSpace(fileRecord.Value.OriginalFileName)
			? $"fatura-{id}.pdf"
			: fileRecord.Value.OriginalFileName;

		Response.Headers.ContentDisposition = $"inline; filename=\"{downloadName}\"";
		return File(bytes, contentType);
	}

	private async Task<string> SaveInvoiceFileToDiskAsync(
		string originalFileName,
		byte[] content,
		CancellationToken ct)
	{
		var ext = Path.GetExtension(originalFileName);
		if (string.IsNullOrWhiteSpace(ext))
			ext = ".pdf";

		var relativeDir = Path.Combine("Storage", "Invoices", DateTime.UtcNow.ToString("yyyy-MM"));
		var absoluteDir = Path.Combine(_env.ContentRootPath, relativeDir);
		Directory.CreateDirectory(absoluteDir);

		var safeName = $"{Guid.NewGuid():N}{ext.ToLowerInvariant()}";
		var relativePath = Path.Combine(relativeDir, safeName);
		var absolutePath = Path.Combine(absoluteDir, safeName);

		await System.IO.File.WriteAllBytesAsync(absolutePath, content, ct);
		return relativePath;
	}
}
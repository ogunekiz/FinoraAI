using System.Text.Json;
using FinoraAI.Api.Models;
using Npgsql;

namespace FinoraAI.Api.Services;

public sealed class PostgresInvoiceRepository
{
	private readonly string _connectionString;

	public PostgresInvoiceRepository(IConfiguration configuration)
	{
		_connectionString =
			configuration.GetConnectionString("AccountingAiDb")
			?? configuration.GetConnectionString("Postgres")
			?? configuration.GetConnectionString("PostgreSql")
			?? configuration.GetConnectionString("DefaultConnection")
			?? configuration["AccountingAiDb"]
			?? configuration["Postgres:ConnectionString"]
			?? configuration["POSTGRES_CONNECTION_STRING"]
			?? throw new InvalidOperationException(
				"PostgreSQL bağlantı dizesi bulunamadı. ConnectionStrings:AccountingAiDb anahtarını kontrol edin.");
	}

	public async Task EnsureSchemaAsync(CancellationToken ct = default)
	{
		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		const string sql = """
			CREATE TABLE IF NOT EXISTS invoices (
				id SERIAL PRIMARY KEY,
				ettn VARCHAR(128),
				invoice_number VARCHAR(128),
				invoice_date VARCHAR(32),
				supplier_name TEXT,
				supplier_vkn_tckn VARCHAR(32),
				currency VARCHAR(16) NOT NULL DEFAULT 'TRY',
				subtotal NUMERIC(18, 2) NOT NULL DEFAULT 0,
				vat_total NUMERIC(18, 2) NOT NULL DEFAULT 0,
				grand_total NUMERIC(18, 2) NOT NULL DEFAULT 0,
				lines_json TEXT NOT NULL DEFAULT '[]',
				status VARCHAR(32) NOT NULL DEFAULT 'Analyzed',
				odoo_move_id INTEGER,
				original_file_name TEXT,
				file_storage_path TEXT,
				file_content_type VARCHAR(128),
				file_sha256 VARCHAR(128),
				created_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
				exported_at_utc TIMESTAMPTZ
			);

			ALTER TABLE invoices ADD COLUMN IF NOT EXISTS original_file_name TEXT;
			ALTER TABLE invoices ADD COLUMN IF NOT EXISTS file_storage_path TEXT;
			ALTER TABLE invoices ADD COLUMN IF NOT EXISTS file_content_type VARCHAR(128);
			ALTER TABLE invoices ADD COLUMN IF NOT EXISTS file_sha256 VARCHAR(128);
			ALTER TABLE invoices ADD COLUMN IF NOT EXISTS exported_at_utc TIMESTAMPTZ;

			CREATE INDEX IF NOT EXISTS ix_invoices_ettn ON invoices (ettn);
			CREATE INDEX IF NOT EXISTS ix_invoices_vkn_inv ON invoices (supplier_vkn_tckn, invoice_number);
			CREATE INDEX IF NOT EXISTS ix_invoices_file_sha256 ON invoices (file_sha256);
			""";

		await using var cmd = new NpgsqlCommand(sql, conn);
		await cmd.ExecuteNonQueryAsync(ct);
	}

	public async Task<int?> FindDuplicateIdAsync(ExtractedInvoiceDto invoice, CancellationToken ct = default)
	{
		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		if (!string.IsNullOrWhiteSpace(invoice.Ettn))
		{
			const string byEttnSql = """
				SELECT id
				FROM invoices
				WHERE LOWER(TRIM(ettn)) = LOWER(TRIM(@ettn))
				ORDER BY id DESC
				LIMIT 1;
				""";

			await using var ettnCmd = new NpgsqlCommand(byEttnSql, conn);
			ettnCmd.Parameters.AddWithValue("ettn", invoice.Ettn.Trim());
			var ettnResult = await ettnCmd.ExecuteScalarAsync(ct);
			if (ettnResult is int ettnId)
				return ettnId;
			if (ettnResult is long ettnLong)
				return (int)ettnLong;
		}

		if (!string.IsNullOrWhiteSpace(invoice.SupplierVknTckn) && !string.IsNullOrWhiteSpace(invoice.InvoiceNumber))
		{
			const string byVknAndNoSql = """
				SELECT id
				FROM invoices
				WHERE TRIM(supplier_vkn_tckn) = TRIM(@vkn)
				  AND LOWER(TRIM(invoice_number)) = LOWER(TRIM(@invNo))
				ORDER BY id DESC
				LIMIT 1;
				""";

			await using var invCmd = new NpgsqlCommand(byVknAndNoSql, conn);
			invCmd.Parameters.AddWithValue("vkn", invoice.SupplierVknTckn.Trim());
			invCmd.Parameters.AddWithValue("invNo", invoice.InvoiceNumber.Trim());
			var invResult = await invCmd.ExecuteScalarAsync(ct);
			if (invResult is int invId)
				return invId;
			if (invResult is long invLong)
				return (int)invLong;
		}

		return null;
	}

	public async Task<int> InsertInvoiceAsync(
		ExtractedInvoiceDto invoice,
		string status = "Analyzed",
		string? originalFileName = null,
		string? fileStoragePath = null,
		string? fileContentType = null,
		string? fileSha256 = null,
		CancellationToken ct = default)
	{
		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		const string sql = """
			INSERT INTO invoices (
				ettn,
				invoice_number,
				invoice_date,
				supplier_name,
				supplier_vkn_tckn,
				currency,
				subtotal,
				vat_total,
				grand_total,
				lines_json,
				status,
				original_file_name,
				file_storage_path,
				file_content_type,
				file_sha256,
				created_at_utc
			)
			VALUES (
				@ettn,
				@invoice_number,
				@invoice_date,
				@supplier_name,
				@supplier_vkn_tckn,
				@currency,
				@subtotal,
				@vat_total,
				@grand_total,
				@lines_json,
				@status,
				@original_file_name,
				@file_storage_path,
				@file_content_type,
				@file_sha256,
				NOW()
			)
			RETURNING id;
			""";

		var linesJson = JsonSerializer.Serialize(invoice.Lines ?? new List<InvoiceLineDto>());
		var currency = string.IsNullOrWhiteSpace(invoice.Currency) ? "TRY" : invoice.Currency.Trim().ToUpperInvariant();

		await using var cmd = new NpgsqlCommand(sql, conn);
		cmd.Parameters.AddWithValue("ettn", (object?)invoice.Ettn ?? DBNull.Value);
		cmd.Parameters.AddWithValue("invoice_number", (object?)invoice.InvoiceNumber ?? DBNull.Value);
		cmd.Parameters.AddWithValue("invoice_date", (object?)invoice.InvoiceDate ?? DBNull.Value);
		cmd.Parameters.AddWithValue("supplier_name", (object?)invoice.SupplierName ?? DBNull.Value);
		cmd.Parameters.AddWithValue("supplier_vkn_tckn", (object?)invoice.SupplierVknTckn ?? DBNull.Value);
		cmd.Parameters.AddWithValue("currency", currency);
		cmd.Parameters.AddWithValue("subtotal", invoice.Subtotal);
		cmd.Parameters.AddWithValue("vat_total", invoice.VatTotal);
		cmd.Parameters.AddWithValue("grand_total", invoice.GrandTotal);
		cmd.Parameters.AddWithValue("lines_json", linesJson);
		cmd.Parameters.AddWithValue("status", status);
		cmd.Parameters.AddWithValue("original_file_name", (object?)originalFileName ?? DBNull.Value);
		cmd.Parameters.AddWithValue("file_storage_path", (object?)fileStoragePath ?? DBNull.Value);
		cmd.Parameters.AddWithValue("file_content_type", (object?)fileContentType ?? DBNull.Value);
		cmd.Parameters.AddWithValue("file_sha256", (object?)fileSha256 ?? DBNull.Value);

		var scalar = await cmd.ExecuteScalarAsync(ct);
		return Convert.ToInt32(scalar);
	}

	public async Task UpdateOdooExportAsync(
		int localInvoiceId,
		int odooMoveId,
		ExtractedInvoiceDto? updatedInvoice = null,
		CancellationToken ct = default)
	{
		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		if (updatedInvoice is not null)
		{
			const string updateWithDataSql = """
				UPDATE invoices
				SET
					odoo_move_id = @odoo_move_id,
					status = 'ExportedToOdoo',
					subtotal = @subtotal,
					vat_total = @vat_total,
					grand_total = @grand_total,
					currency = @currency,
					lines_json = @lines_json,
					exported_at_utc = NOW()
				WHERE id = @id;
				""";

			var linesJson = JsonSerializer.Serialize(updatedInvoice.Lines ?? new List<InvoiceLineDto>());
			var currency = string.IsNullOrWhiteSpace(updatedInvoice.Currency)
				? "TRY"
				: updatedInvoice.Currency.Trim().ToUpperInvariant();

			await using var cmd = new NpgsqlCommand(updateWithDataSql, conn);
			cmd.Parameters.AddWithValue("id", localInvoiceId);
			cmd.Parameters.AddWithValue("odoo_move_id", odooMoveId);
			cmd.Parameters.AddWithValue("subtotal", updatedInvoice.Subtotal);
			cmd.Parameters.AddWithValue("vat_total", updatedInvoice.VatTotal);
			cmd.Parameters.AddWithValue("grand_total", updatedInvoice.GrandTotal);
			cmd.Parameters.AddWithValue("currency", currency);
			cmd.Parameters.AddWithValue("lines_json", linesJson);
			await cmd.ExecuteNonQueryAsync(ct);
			return;
		}

		const string updateStatusOnlySql = """
			UPDATE invoices
			SET
				odoo_move_id = @odoo_move_id,
				status = 'ExportedToOdoo',
				exported_at_utc = NOW()
			WHERE id = @id;
			""";

		await using var statusCmd = new NpgsqlCommand(updateStatusOnlySql, conn);
		statusCmd.Parameters.AddWithValue("id", localInvoiceId);
		statusCmd.Parameters.AddWithValue("odoo_move_id", odooMoveId);
		await statusCmd.ExecuteNonQueryAsync(ct);
	}

	public async Task<List<ExportedInvoiceListItemDto>> GetExportedInvoicesAsync(CancellationToken ct = default)
	{
		var items = new List<ExportedInvoiceListItemDto>();

		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		const string sql = """
			SELECT
				id,
				odoo_move_id,
				supplier_name,
				supplier_vkn_tckn,
				invoice_number,
				ettn,
				invoice_date,
				currency,
				subtotal,
				vat_total,
				grand_total,
				status,
				original_file_name,
				file_storage_path,
				COALESCE(exported_at_utc, created_at_utc) AS sort_date
			FROM invoices
			WHERE status = 'ExportedToOdoo' OR odoo_move_id IS NOT NULL
			ORDER BY COALESCE(exported_at_utc, created_at_utc) DESC, id DESC;
			""";

		await using var cmd = new NpgsqlCommand(sql, conn);
		await using var reader = await cmd.ExecuteReaderAsync(ct);

		while (await reader.ReadAsync(ct))
		{
			var storagePath = reader.IsDBNull(13) ? null : reader.GetString(13);

			items.Add(new ExportedInvoiceListItemDto
			{
				Id = reader.GetInt32(0),
				OdooMoveId = reader.IsDBNull(1) ? null : reader.GetInt32(1),
				SupplierName = reader.IsDBNull(2) ? null : reader.GetString(2),
				SupplierVknTckn = reader.IsDBNull(3) ? null : reader.GetString(3),
				InvoiceNumber = reader.IsDBNull(4) ? null : reader.GetString(4),
				Ettn = reader.IsDBNull(5) ? null : reader.GetString(5),
				InvoiceDate = reader.IsDBNull(6) ? null : reader.GetString(6),
				Currency = reader.IsDBNull(7) ? "TRY" : reader.GetString(7),
				Subtotal = reader.IsDBNull(8) ? 0m : reader.GetDecimal(8),
				VatTotal = reader.IsDBNull(9) ? 0m : reader.GetDecimal(9),
				GrandTotal = reader.IsDBNull(10) ? 0m : reader.GetDecimal(10),
				Status = reader.IsDBNull(11) ? "ExportedToOdoo" : reader.GetString(11),
				OriginalFileName = reader.IsDBNull(12) ? null : reader.GetString(12),
				HasFile = !string.IsNullOrWhiteSpace(storagePath),
				CreatedAtUtc = reader.GetDateTime(14)
			});
		}

		return items;
	}

	public async Task<(string? OriginalFileName, string? StoragePath, string? ContentType)?> GetInvoiceFileInfoAsync(
		int invoiceId,
		CancellationToken ct = default)
	{
		await using var conn = new NpgsqlConnection(_connectionString);
		await conn.OpenAsync(ct);

		const string sql = """
			SELECT
				original_file_name,
				file_storage_path,
				file_content_type
			FROM invoices
			WHERE id = @id
			LIMIT 1;
			""";

		await using var cmd = new NpgsqlCommand(sql, conn);
		cmd.Parameters.AddWithValue("id", invoiceId);

		await using var reader = await cmd.ExecuteReaderAsync(ct);
		if (!await reader.ReadAsync(ct))
			return null;

		var fileName = reader.IsDBNull(0) ? null : reader.GetString(0);
		var storagePath = reader.IsDBNull(1) ? null : reader.GetString(1);
		var contentType = reader.IsDBNull(2) ? null : reader.GetString(2);

		return (fileName, storagePath, contentType);
	}
}
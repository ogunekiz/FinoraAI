import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

interface InvoiceLineDto {
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  suggested_tdhp_code: string;
  is_kkeg_candidate: boolean;
}

interface ExtractedInvoiceDto {
  ettn: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier_name: string | null;
  supplier_vkn_tckn: string | null;
  currency: string;
  subtotal: number;
  vat_total: number;
  grand_total: number;
  lines: InvoiceLineDto[];
}

interface ProcessInvoiceResponse {
  localInvoiceId: number;
  isDuplicate: boolean;
  isVknTcknValid: boolean;
  warnings: string[];
  invoice: ExtractedInvoiceDto;
  odooMoveId: number | null;
  status: string;
  originalFileName?: string | null;
}

interface ExportedInvoiceListItemDto {
  id: number;
  odooMoveId: number | null;
  supplierName: string | null;
  supplierVknTckn: string | null;
  invoiceNumber: string | null;
  ettn: string | null;
  invoiceDate: string | null;
  currency: string;
  subtotal: number;
  vatTotal: number;
  grandTotal: number;
  status: string;
  originalFileName: string | null;
  hasFile: boolean;
  createdAtUtc: string;
}

interface ToastState {
  id: number;
  message: string;
  tone: "success" | "error";
}

type ActiveTab = "analyze" | "exported";

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
  "http://localhost:5130";

const lockedInputStyle: React.CSSProperties = {
  padding: "9px 11px",
  borderRadius: 8,
  border: "1px solid #e2e8f0",
  background: "#f1f5f9",
  color: "#475569",
  fontSize: 14,
  cursor: "not-allowed",
};

const editableInputStyle = (disabled: boolean): React.CSSProperties => ({
  padding: "9px 11px",
  borderRadius: 8,
  border: "1px solid #cbd5e1",
  background: disabled ? "#f8fafc" : "#ffffff",
  color: disabled ? "#64748b" : "#0f172a",
  fontSize: 14,
  cursor: disabled ? "not-allowed" : "text",
});

const tableCellInputStyle = (
  disabled: boolean,
  align: "left" | "right" = "left"
): React.CSSProperties => ({
  width: "100%",
  boxSizing: "border-box",
  padding: "7px 9px",
  borderRadius: 7,
  border: "1px solid #cbd5e1",
  fontSize: 13,
  textAlign: align,
  background: disabled ? "#f8fafc" : "#ffffff",
  color: disabled ? "#64748b" : "#0f172a",
  cursor: disabled ? "not-allowed" : "text",
});

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>("analyze");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [useGemini, setUseGemini] = useState<boolean>(false);

  const [meta, setMeta] = useState<ProcessInvoiceResponse | null>(null);
  const [editableInvoice, setEditableInvoice] = useState<ExtractedInvoiceDto | null>(
    null
  );

  const [exportedList, setExportedList] = useState<ExportedInvoiceListItemDto[]>([]);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(false);

  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const isAlreadyRegistered = Boolean(meta?.isDuplicate);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = (message: string, tone: "success" | "error" = "success") => {
    setToast({ id: Date.now(), message, tone });
  };

  const loadExportedInvoices = async () => {
    setIsLoadingList(true);
    try {
      const resp = await fetch(`${API_BASE_URL}/api/Invoices/exported`);
      if (!resp.ok) {
        const msg = await resp.text();
        throw new Error(msg || "Aktarılan faturalar listelenemedi.");
      }
      const data: ExportedInvoiceListItemDto[] = await resp.json();
      const sorted = Array.isArray(data)
        ? [...data].sort((a, b) => {
            const timeA = new Date(a.createdAtUtc).getTime() || 0;
            const timeB = new Date(b.createdAtUtc).getTime() || 0;
            if (timeB !== timeA) return timeB - timeA;
            return b.id - a.id;
          })
        : [];
      setExportedList(sorted);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Liste yüklenirken hata oluştu.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    if (activeTab === "exported") {
      void loadExportedInvoices();
    }
  }, [activeTab]);

  const resetWorkspaceAfterExport = () => {
    setSelectedFile(null);
    setEditableInvoice(null);
    setMeta(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setMeta(null);
    setEditableInvoice(null);
    setError(null);
  };

  const handleAnalyzeSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedFile) {
      setError("Lütfen önce bir fatura dosyası seçin.");
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setMeta(null);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("useGemini", String(useGemini));

      const resp = await fetch(`${API_BASE_URL}/api/Invoices/analyze`, {
        method: "POST",
        body: formData,
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(errText || "Analiz sırasında hata oluştu.");
      }

      const data: ProcessInvoiceResponse = await resp.json();
      setMeta(data);

      const normalizedLines: InvoiceLineDto[] = Array.isArray(data.invoice?.lines)
        ? data.invoice.lines.map((l) => ({
            description: l.description ?? "",
            quantity: Number(l.quantity ?? 1),
            unit_price: Number(l.unit_price ?? 0),
            vat_rate: Number(l.vat_rate ?? 20),
            line_total: Number(l.line_total ?? 0),
            suggested_tdhp_code: l.suggested_tdhp_code ?? "770010",
            is_kkeg_candidate: Boolean(l.is_kkeg_candidate ?? false),
          }))
        : [];

      setEditableInvoice({
        ...data.invoice,
        currency: data.invoice.currency || "TRY",
        lines: normalizedLines,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bilinmeyen hata oluştu.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateAmountField = (
    key: "subtotal" | "vat_total" | "grand_total",
    value: number
  ) => {
    if (isAlreadyRegistered) return;
    setEditableInvoice((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const updateLine = <K extends keyof InvoiceLineDto>(
    index: number,
    key: K,
    value: InvoiceLineDto[K]
  ) => {
    if (isAlreadyRegistered) return;
    setEditableInvoice((prev) => {
      if (!prev) return prev;
      const nextLines = prev.lines.map((line, i) =>
        i === index ? { ...line, [key]: value } : line
      );
      return { ...prev, lines: nextLines };
    });
  };

  const handleExportToOdoo = async () => {
    if (!editableInvoice || isAlreadyRegistered) return;

    setIsExporting(true);
    setError(null);

    try {
      const resp = await fetch(`${API_BASE_URL}/api/Invoices/export-to-odoo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          localInvoiceId: meta?.localInvoiceId ?? null,
          invoice: editableInvoice,
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(errText || "Odoo'ya aktarım sırasında hata oluştu.");
      }

      const exported: ProcessInvoiceResponse = await resp.json();
      const moveInfo = exported.odooMoveId
        ? `Taslak #${exported.odooMoveId}`
        : "Tamamlandı";

      resetWorkspaceAfterExport();
      setActiveTab("exported");
      await loadExportedInvoices();
      showToast(
        `Odoo'ya aktarım tamamlandı (${moveInfo}). Aktarılan faturalar listesi açıldı.`,
        "success"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Bilinmeyen aktarım hatası.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenOriginalFile = (invoiceId: number) => {
    const url = `${API_BASE_URL}/api/Invoices/${invoiceId}/file`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const formatMoney = (val: number, currency = "TRY") =>
    `${Number(val || 0).toLocaleString("tr-TR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} ${currency}`;

  const deduplicatedWarnings = Array.from(
    new Set(
      (meta?.warnings ?? []).filter(
        (w) => !w.toLowerCase().includes("sistemde zaten kayıtlı")
      )
    )
  );

  const combinedWarnings = [
    ...(isAlreadyRegistered
      ? [
          `Bu fatura sistemde zaten kayıtlı (Yerel Kayıt #${meta?.localInvoiceId}). Yalnızca görüntüleme modundadır; düzenlenemez ve yeniden Odoo'ya aktarılamaz.`,
        ]
      : []),
    ...deduplicatedWarnings,
  ];

  const isExportDisabled = isExporting || isAlreadyRegistered;

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(180deg, #f8fafc 0%, #eef2f6 100%)",
        padding: "32px 20px",
        fontFamily:
          "Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: "#0f172a",
      }}
    >
      {toast && (
        <div
          role="status"
          style={{
            position: "fixed",
            top: 20,
            right: 20,
            zIndex: 9999,
            maxWidth: 440,
            padding: "14px 18px",
            borderRadius: 12,
            background: toast.tone === "success" ? "#065f46" : "#991b1b",
            color: "#ffffff",
            boxShadow: "0 12px 30px rgba(15, 23, 42, 0.22)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            fontSize: 13.5,
            fontWeight: 500,
          }}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Kapat"
            style={{
              background: "transparent",
              border: "none",
              color: "#ffffff",
              fontSize: 16,
              fontWeight: 700,
              cursor: "pointer",
              lineHeight: 1,
              padding: 0,
            }}
          >
            ×
          </button>
        </div>
      )}

      <div style={{ maxWidth: 1240, margin: "0 auto" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            flexWrap: "wrap",
            gap: 14,
            marginBottom: 20,
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: "-0.02em",
              }}
            >
              FinoraAI Fatura Yönetimi ve Odoo Aktarım
            </h1>
            <p style={{ margin: "4px 0 0", fontSize: 14, color: "#475569" }}>
              Fatura analiz edin, Odoo taslağına aktarın veya aktarılan faturalar ve orijinal belgeler arasında gezinin.
            </p>
          </div>

          <div style={{ display: "inline-flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => setActiveTab("analyze")}
              style={{
                padding: "9px 16px",
                borderRadius: 10,
                border: "1px solid #cbd5e1",
                background: activeTab === "analyze" ? "#0f172a" : "#ffffff",
                color: activeTab === "analyze" ? "#ffffff" : "#334155",
                fontSize: 13.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Analiz ve Aktarım
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("exported")}
              style={{
                padding: "9px 16px",
                borderRadius: 10,
                border: "1px solid #cbd5e1",
                background: activeTab === "exported" ? "#0f172a" : "#ffffff",
                color: activeTab === "exported" ? "#ffffff" : "#334155",
                fontSize: 13.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Aktarılan Faturalar
            </button>
          </div>
        </div>

        {error && (
          <div
            style={{
              padding: "12px 16px",
              borderRadius: 12,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#991b1b",
              fontSize: 14,
              marginBottom: 16,
            }}
          >
            {error}
          </div>
        )}

        {activeTab === "analyze" ? (
          <>
            <div
              style={{
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                borderRadius: 14,
                padding: 20,
                boxShadow: "0 6px 24px rgba(15, 23, 42, 0.04)",
                marginBottom: 20,
              }}
            >
              <form
                onSubmit={handleAnalyzeSubmit}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 14,
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 14,
                    alignItems: "center",
                  }}
                >
                  <input
                    ref={fileInputRef}
                    id="invoice-file-input"
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    style={{ display: "none" }}
                  />

                  <label
                    htmlFor="invoice-file-input"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: "1px solid #cbd5e1",
                      background: selectedFile ? "#f0fdf4" : "#f8fafc",
                      color: "#0f172a",
                      fontSize: 13.5,
                      fontWeight: 500,
                      cursor: "pointer",
                      maxWidth: 380,
                    }}
                  >
                    <span
                      style={{
                        padding: "4px 10px",
                        borderRadius: 7,
                        background: "#0f172a",
                        color: "#ffffff",
                        fontSize: 12,
                        fontWeight: 600,
                        flexShrink: 0,
                      }}
                    >
                      Fatura Seç
                    </span>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        color: selectedFile ? "#065f46" : "#64748b",
                      }}
                    >
                      {selectedFile ? selectedFile.name : "Henüz fatura seçilmedi"}
                    </span>
                  </label>

                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "8px 14px",
                      borderRadius: 10,
                      border: "1px solid #e2e8f0",
                      background: "#f8fafc",
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: !useGemini ? "#0f172a" : "#64748b",
                      }}
                    >
                      Ollama
                    </span>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={useGemini}
                      aria-label="Ollama veya Gemini Seç"
                      onClick={() => setUseGemini((prev) => !prev)}
                      style={{
                        position: "relative",
                        width: 50,
                        height: 28,
                        borderRadius: 999,
                        border: "none",
                        background: useGemini ? "#2563eb" : "#94a3b8",
                        cursor: "pointer",
                        padding: 0,
                        transition: "background 0.2s ease",
                        flexShrink: 0,
                      }}
                    >
                      <span
                        style={{
                          position: "absolute",
                          top: 3,
                          left: useGemini ? 25 : 3,
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: "#ffffff",
                          boxShadow: "0 1px 4px rgba(0,0,0,0.25)",
                          transition: "left 0.2s ease",
                        }}
                      />
                    </button>

                    <span
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: useGemini ? "#1d4ed8" : "#64748b",
                      }}
                    >
                      Gemini
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAnalyzing || !selectedFile}
                  style={{
                    padding: "10px 20px",
                    borderRadius: 10,
                    border: "none",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: isAnalyzing || !selectedFile ? "not-allowed" : "pointer",
                    opacity: isAnalyzing || !selectedFile ? 0.55 : 1,
                    boxShadow: "0 2px 8px rgba(37, 99, 235, 0.25)",
                  }}
                >
                  {isAnalyzing ? "Analiz Ediliyor..." : "Analiz Et"}
                </button>
              </form>
            </div>

            {combinedWarnings.length > 0 && (
              <div
                style={{
                  padding: "12px 16px",
                  borderRadius: 12,
                  background: "#fffbeb",
                  border: "1px solid #fde68a",
                  color: "#92400e",
                  fontSize: 13,
                  marginBottom: 16,
                }}
              >
                <strong>Bilgilendirme &amp; Uyarılar</strong>
                <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                  {combinedWarnings.map((w, idx) => (
                    <li key={idx} style={{ marginBottom: 3 }}>
                      {w}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {editableInvoice && (
              <div
                style={{
                  background: "#ffffff",
                  border: "1px solid #e2e8f0",
                  borderRadius: 14,
                  padding: 20,
                  boxShadow: "0 6px 24px rgba(15, 23, 42, 0.04)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 12,
                    paddingBottom: 16,
                    marginBottom: 18,
                    borderBottom: "1px solid #e2e8f0",
                  }}
                >
                  <div>
                    <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                      Fatura Detayları ve Kalemler
                    </h2>
                    <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                      Mod:{" "}
                      <strong>
                        {isAlreadyRegistered ? "Kayıtlı (Salt Okunur)" : "Düzenlenebilir"}
                      </strong>
                      {meta?.localInvoiceId ? ` · Yerel Kayıt #${meta.localInvoiceId}` : ""}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleExportToOdoo}
                    disabled={isExportDisabled}
                    style={{
                      padding: "10px 20px",
                      borderRadius: 10,
                      border: "none",
                      background: isAlreadyRegistered ? "#94a3b8" : "#059669",
                      color: "#ffffff",
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: isExportDisabled ? "not-allowed" : "pointer",
                      opacity: isExportDisabled ? 0.6 : 1,
                      boxShadow: isExportDisabled
                        ? "none"
                        : "0 2px 8px rgba(5, 150, 105, 0.25)",
                    }}
                  >
                    {isExporting
                      ? "Odoo'ya Aktarılıyor..."
                      : isAlreadyRegistered
                      ? "Kayıtlı Fatura (Aktarılamaz)"
                      : "Odoo'ya Aktar"}
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                    gap: 12,
                    marginBottom: 20,
                  }}
                >
                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 12,
                      padding: "12px 14px",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>
                      MATRAH (ARA TOPLAM)
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatMoney(editableInvoice.subtotal, editableInvoice.currency)}
                    </div>
                  </div>

                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 12,
                      padding: "12px 14px",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>
                      TOPLAM KDV
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatMoney(editableInvoice.vat_total, editableInvoice.currency)}
                    </div>
                  </div>

                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 12,
                      padding: "12px 14px",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>
                      GENEL TOPLAM
                    </div>
                    <div
                      style={{
                        fontSize: 18,
                        fontWeight: 700,
                        color: "#1d4ed8",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatMoney(editableInvoice.grand_total, editableInvoice.currency)}
                    </div>
                  </div>

                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 12,
                      padding: "12px 14px",
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>
                      KALEM SAYISI
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {editableInvoice.lines.length}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                    gap: 14,
                    marginBottom: 24,
                  }}
                >
                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Tedarikçi Ünvanı (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.supplier_name ?? ""}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    VKN / TCKN (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.supplier_vkn_tckn ?? ""}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Fatura No (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.invoice_number ?? ""}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    ETTN (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.ettn ?? ""}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Fatura Tarihi (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.invoice_date ?? ""}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Para Birimi (Sabit)
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={editableInvoice.currency}
                      style={lockedInputStyle}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Matrah
                    <input
                      type="number"
                      step="0.01"
                      disabled={isAlreadyRegistered}
                      value={editableInvoice.subtotal}
                      onChange={(e) =>
                        updateAmountField("subtotal", Number(e.target.value) || 0)
                      }
                      style={editableInputStyle(isAlreadyRegistered)}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    KDV Toplamı
                    <input
                      type="number"
                      step="0.01"
                      disabled={isAlreadyRegistered}
                      value={editableInvoice.vat_total}
                      onChange={(e) =>
                        updateAmountField("vat_total", Number(e.target.value) || 0)
                      }
                      style={editableInputStyle(isAlreadyRegistered)}
                    />
                  </label>

                  <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12, fontWeight: 600, color: "#334155" }}>
                    Genel Toplam
                    <input
                      type="number"
                      step="0.01"
                      disabled={isAlreadyRegistered}
                      value={editableInvoice.grand_total}
                      onChange={(e) =>
                        updateAmountField("grand_total", Number(e.target.value) || 0)
                      }
                      style={editableInputStyle(isAlreadyRegistered)}
                    />
                  </label>
                </div>

                <h3 style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 700 }}>
                  Fatura Kalemleri
                </h3>

                <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 12 }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                          Açıklama
                        </th>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right", width: 95 }}>
                          Miktar
                        </th>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right", width: 120 }}>
                          Birim Fiyat
                        </th>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right", width: 85 }}>
                          KDV %
                        </th>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right", width: 120 }}>
                          Tutar
                        </th>
                        <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "left", width: 105 }}>
                          TDHP Kodu
                        </th>
                        <th
                          title="Kanunen Kabul Edilmeyen Gider"
                          style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "center", width: 75 }}
                        >
                          KKEG
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {editableInvoice.lines.map((line, idx) => (
                        <tr key={idx}>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="text"
                              disabled={isAlreadyRegistered}
                              value={line.description}
                              onChange={(e) => updateLine(idx, "description", e.target.value)}
                              style={tableCellInputStyle(isAlreadyRegistered, "left")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="number"
                              step="0.01"
                              disabled={isAlreadyRegistered}
                              value={line.quantity}
                              onChange={(e) =>
                                updateLine(idx, "quantity", Number(e.target.value) || 0)
                              }
                              style={tableCellInputStyle(isAlreadyRegistered, "right")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="number"
                              step="0.01"
                              disabled={isAlreadyRegistered}
                              value={line.unit_price}
                              onChange={(e) =>
                                updateLine(idx, "unit_price", Number(e.target.value) || 0)
                              }
                              style={tableCellInputStyle(isAlreadyRegistered, "right")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="number"
                              step="0.01"
                              disabled={isAlreadyRegistered}
                              value={line.vat_rate}
                              onChange={(e) =>
                                updateLine(idx, "vat_rate", Number(e.target.value) || 0)
                              }
                              style={tableCellInputStyle(isAlreadyRegistered, "right")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="number"
                              step="0.01"
                              disabled={isAlreadyRegistered}
                              value={line.line_total}
                              onChange={(e) =>
                                updateLine(idx, "line_total", Number(e.target.value) || 0)
                              }
                              style={tableCellInputStyle(isAlreadyRegistered, "right")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9" }}>
                            <input
                              type="text"
                              disabled={isAlreadyRegistered}
                              value={line.suggested_tdhp_code}
                              onChange={(e) =>
                                updateLine(idx, "suggested_tdhp_code", e.target.value)
                              }
                              style={tableCellInputStyle(isAlreadyRegistered, "left")}
                            />
                          </td>
                          <td style={{ padding: "8px 10px", borderBottom: "1px solid #f1f5f9", textAlign: "center" }}>
                            <input
                              type="checkbox"
                              disabled={isAlreadyRegistered}
                              checked={line.is_kkeg_candidate}
                              onChange={(e) =>
                                updateLine(idx, "is_kkeg_candidate", e.target.checked)
                              }
                              style={{
                                width: 16,
                                height: 16,
                                cursor: isAlreadyRegistered ? "not-allowed" : "pointer",
                              }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        ) : (
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e2e8f0",
              borderRadius: 14,
              padding: 20,
              boxShadow: "0 6px 24px rgba(15, 23, 42, 0.04)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 16,
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                  Odoo'ya Aktarılan Faturalar
                </h2>
                <p style={{ margin: "4px 0 0", fontSize: 13, color: "#64748b" }}>
                  En son aktarılan kayıt en üstte listelenir; yanındaki butonla orijinal belgeyi açabilirsiniz.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void loadExportedInvoices()}
                disabled={isLoadingList}
                style={{
                  padding: "8px 14px",
                  borderRadius: 9,
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#0f172a",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {isLoadingList ? "Yenileniyor..." : "Listeyi Yenile"}
              </button>
            </div>

            <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 12 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "center", width: 95 }}>
                      Odoo ID
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                      Fatura No
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                      Tedarikçi / VKN
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                      Tarih
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right" }}>
                      Matrah
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right" }}>
                      KDV
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "right" }}>
                      Genel Toplam
                    </th>
                    <th style={{ background: "#f1f5f9", color: "#334155", fontWeight: 700, padding: "10px", borderBottom: "1px solid #cbd5e1", textAlign: "center" }}>
                      Belge
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {exportedList.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        style={{ padding: 24, textAlign: "center", color: "#64748b" }}
                      >
                        {isLoadingList
                          ? "Faturalar yükleniyor..."
                          : "Henüz Odoo'ya aktarılmış fatura kaydı bulunmuyor."}
                      </td>
                    </tr>
                  ) : (
                    exportedList.map((item) => (
                      <tr key={item.id}>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", textAlign: "center", fontWeight: 700, color: "#059669" }}>
                          {item.odooMoveId ? `#${item.odooMoveId}` : "—"}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", fontWeight: 600 }}>
                          {item.invoiceNumber || "—"}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9" }}>
                          <div>{item.supplierName || "Bilinmeyen Tedarikçi"}</div>
                          <small style={{ color: "#64748b" }}>
                            {item.supplierVknTckn || "VKN/TCKN yok"}
                          </small>
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", whiteSpace: "nowrap" }}>
                          {item.invoiceDate || "—"}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {formatMoney(item.subtotal, item.currency)}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {formatMoney(item.vatTotal, item.currency)}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", textAlign: "right", fontWeight: 700, color: "#1d4ed8", fontVariantNumeric: "tabular-nums" }}>
                          {formatMoney(item.grandTotal, item.currency)}
                        </td>
                        <td style={{ padding: "10px", borderBottom: "1px solid #f1f5f9", textAlign: "center" }}>
                          <button
                            type="button"
                            disabled={!item.hasFile}
                            onClick={() => handleOpenOriginalFile(item.id)}
                            title={item.originalFileName || "Orijinal faturayı aç"}
                            style={{
                              padding: "6px 12px",
                              borderRadius: 8,
                              border: "1px solid #cbd5e1",
                              background: item.hasFile ? "#eff6ff" : "#f1f5f9",
                              color: item.hasFile ? "#1d4ed8" : "#94a3b8",
                              fontSize: 12.5,
                              fontWeight: 600,
                              cursor: item.hasFile ? "pointer" : "not-allowed",
                            }}
                          >
                            {item.hasFile ? "Faturayı Aç" : "Dosya Yok"}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
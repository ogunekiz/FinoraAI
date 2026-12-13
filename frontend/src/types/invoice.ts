export interface InvoiceLine {
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  suggested_tdhp_code: string;
  is_kkeg_candidate: boolean;
}

export interface ExtractedInvoice {
  ettn?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  supplier_name?: string | null;
  supplier_vkn_tckn?: string | null;
  currency: string;
  subtotal: number;
  vat_total: number;
  grand_total: number;
  lines: InvoiceLine[];
}

export interface ProcessInvoiceResponse {
  localInvoiceId: number;
  isDuplicate: boolean;
  isVknTcknValid: boolean;
  warnings: string[];
  invoice: ExtractedInvoice;
  odooMoveId?: number | null;
  status: string;
}
from pathlib import Path
from fpdf import FPDF
from fpdf.enums import XPos, YPos


def create_sample_invoice_pdf(output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)

    pdf = FPDF()
    pdf.add_page()
    pdf.set_auto_page_break(auto=True, margin=15)

    pdf.set_font("Helvetica", "B", 16)
    pdf.cell(0, 10, "E-ARSIV FATURA BILGILENDIRME", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_font("Helvetica", "", 10)
    pdf.ln(3)
    pdf.multi_cell(
        0,
        6,
        "Satici Unvan: Bulut Bilisim Hizmetleri A.S.\n"
        "VKN / TCKN: 9876543210\n"
        "Alici Unvan: Finora Teknoloji ve Danismanlik A.S.\n"
        "Alici VKN: 1234567890\n"
        "Fatura No: FNR2026000000101\n"
        "ETTN: 8a4f2c10-9b3e-4d1a-8c72-112233445566\n"
        "Fatura Tarihi: 2026-12-11\n"
        "Para Birimi: TRY",
    )

    pdf.ln(5)
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 8, "Mal / Hizmet Kalemleri", new_x=XPos.LMARGIN, new_y=YPos.NEXT)

    pdf.set_font("Helvetica", "", 10)
    pdf.multi_cell(
        0,
        6,
        "1. Bulut Sunucu ve VPS Hizmeti (Aralik 2026) | Miktar: 1 | Birim Fiyat: 10000.00 | KDV %20 | Tutar: 10000.00\n"
        "2. Yedekleme ve Guvenlik Eklentisi | Miktar: 1 | Birim Fiyat: 2500.00 | KDV %20 | Tutar: 2500.00",
    )

    pdf.ln(5)
    pdf.set_font("Helvetica", "B", 11)
    pdf.multi_cell(
        0,
        6,
        "Mal / Hizmet Toplam Tutari (Matrah): 12500.00 TRY\n"
        "Hesaplanan KDV (%20): 2500.00 TRY\n"
        "Odenecek Tutar (Genel Toplam): 15000.00 TRY",
    )

    pdf.output(str(output_path))
    print(f"PDF kaydedildi: {output_path}")


if __name__ == "__main__":
    create_sample_invoice_pdf(Path("/app/sample_fatura_bulut.pdf"))
import io
import json
import os
import re
from typing import Any, Literal

import httpx
import pdfplumber
from fastapi import FastAPI, File, Form, HTTPException, UploadFile

app = FastAPI(title="FinoraAI Extractor", version="2.0.0")

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://ollama:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:3b")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()

SYSTEM_PROMPT = """Sen Türkiye muhasebe standartlarına (VUK, e-Fatura/e-Arşiv, TDHP, KKEG) uygun fatura ayrıştırıcı bir asistansın.
Sana verilen PDF metninden yalnızca geçerli tek bir JSON nesnesi üret. Markdown veya ek açıklama yazma.

Kurallar:
1. `subtotal` (Matrah / Ara Toplam): Mal/hizmet kalemlerinin KDV hariç toplamıdır; kalem `line_total` toplamlarıyla uyumlu olmalıdır.
2. `vat_total` (Toplam KDV): Faturadaki toplam KDV tutarıdır.
3. `grand_total` (Genel Toplam): Genellikle `subtotal + vat_total` değerine eşittir. Belgede `YAZIYLA#...#` varsa rakamsal toplamla çapraz kontrol yap.
4. Türk sayı biçiminde nokta binlik (`10.000,00` -> `10000.00`), virgül ondalık ayrıntısıdır. Tüm tutarları ondalık sayı (`float`) döndür.
5. Belgede açık bir ETTN (UUID) yoksa `ettn` değerini `null` yap; irsaliye numarasını ETTN sanma.
6. Her kalem (`lines`) için `description`, `quantity`, `unit_price`, `vat_rate`, `line_total`, `suggested_tdhp_code` ve `is_kkeg` döndür.

JSON şeması:
{
  "supplier_name": "string | null",
  "supplier_vkn_tckn": "string | null",
  "invoice_number": "string | null",
  "ettn": "string | null",
  "invoice_date": "YYYY-MM-DD | null",
  "currency": "TRY",
  "subtotal": 0.0,
  "vat_total": 0.0,
  "grand_total": 0.0,
  "lines": [
    {
      "description": "string",
      "quantity": 1.0,
      "unit_price": 0.0,
      "vat_rate": 20.0,
      "line_total": 0.0,
      "suggested_tdhp_code": "770010",
      "is_kkeg": false
    }
  ]
}
"""


def extract_text_from_pdf_bytes(pdf_bytes: bytes) -> str:
    pages: list[str] = []
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        for index, page in enumerate(pdf.pages, start=1):
            layout_text = page.extract_text(layout=True)
            fallback_text = page.extract_text()
            text = (layout_text or fallback_text or "").strip()
            if text:
                pages.append(f"=== SAYFA {index} ===\n{text}")
    return "\n\n".join(pages)


def parse_tr_number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)

    s = str(value).strip()
    if not s:
        return None

    s = re.sub(r"[^\d,.-]", "", s)
    if not s:
        return None

    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts[-1]) in (1, 2):
            s = "".join(parts[:-1]).replace(".", "") + "." + parts[-1]
        else:
            s = s.replace(",", "")
    elif "." in s:
        parts = s.split(".")
        if len(parts) > 1 and all(len(p) == 3 for p in parts[1:]):
            s = "".join(parts)

    try:
        return float(s)
    except ValueError:
        return None


def reconcile_totals(data: dict[str, Any]) -> dict[str, Any]:
    lines = data.get("lines")
    if not isinstance(lines, list):
        lines = []
        data["lines"] = lines

    computed_subtotal = 0.0
    normalized_lines: list[dict[str, Any]] = []

    for line in lines:
        if not isinstance(line, dict):
            continue
        qty = parse_tr_number(line.get("quantity"))
        if qty is None or qty <= 0:
            qty = 1.0

        unit_price = parse_tr_number(line.get("unit_price"))
        if unit_price is None:
            unit_price = 0.0

        line_total = parse_tr_number(line.get("line_total"))
        if line_total is None or line_total <= 0:
            line_total = round(qty * unit_price, 2)

        vat_rate = parse_tr_number(line.get("vat_rate"))
        if vat_rate is None:
            vat_rate = 20.0

        tdhp = str(line.get("suggested_tdhp_code") or "770010").strip()
        is_kkeg = bool(line.get("is_kkeg", False))
        desc = str(line.get("description") or "Fatura Kalemi").strip()

        normalized_line = {
            "description": desc,
            "quantity": round(qty, 4),
            "unit_price": round(unit_price, 2),
            "vat_rate": round(vat_rate, 2),
            "line_total": round(line_total, 2),
            "suggested_tdhp_code": tdhp,
            "is_kkeg": is_kkeg,
        }
        normalized_lines.append(normalized_line)
        computed_subtotal += normalized_line["line_total"]

    data["lines"] = normalized_lines
    computed_subtotal = round(computed_subtotal, 2)

    subtotal = parse_tr_number(data.get("subtotal"))
    vat_total = parse_tr_number(data.get("vat_total"))
    grand_total = parse_tr_number(data.get("grand_total"))

    if computed_subtotal > 0 and (
        subtotal is None or abs(subtotal - computed_subtotal) > 1.0
    ):
        subtotal = computed_subtotal

    if subtotal is not None and subtotal > 0:
        if grand_total is not None and vat_total is not None:
            if abs((subtotal + vat_total) - grand_total) > 1.0 and grand_total > subtotal:
                vat_total = round(grand_total - subtotal, 2)
        elif grand_total is not None and grand_total >= subtotal and vat_total is None:
            vat_total = round(grand_total - subtotal, 2)
        elif vat_total is not None and grand_total is None:
            grand_total = round(subtotal + vat_total, 2)

    currency = str(data.get("currency") or "TRY").strip().upper()
    if currency in ("TL", "YTL"):
        currency = "TRY"

    data["currency"] = currency
    data["subtotal"] = subtotal if subtotal is not None else 0.0
    data["vat_total"] = vat_total if vat_total is not None else 0.0
    data["grand_total"] = (
        grand_total
        if grand_total is not None
        else round(data["subtotal"] + data["vat_total"], 2)
    )
    return data


def parse_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Model geçerli JSON döndürmedi: {exc}",
        ) from exc

    if not isinstance(parsed, dict):
        raise HTTPException(status_code=502, detail="Model yanıtı JSON nesnesi değil.")
    return parsed


async def extract_with_ollama(prompt_text: str) -> dict[str, Any]:
    payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "format": "json",
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt_text},
        ],
        "options": {
            "temperature": 0.1,
            "num_ctx": 2048,
            "num_predict": 700,
        },
    }

    async with httpx.AsyncClient(timeout=300.0) as client:
        resp = await client.post(f"{OLLAMA_BASE_URL}/api/chat", json=payload)
        resp.raise_for_status()
        body = resp.json()

    content = body.get("message", {}).get("content", "") if isinstance(body, dict) else ""
    return parse_json_object(content)


async def extract_with_gemini(prompt_text: str) -> dict[str, Any]:
    if not GEMINI_API_KEY:
        raise HTTPException(
            status_code=400,
            detail="GEMINI_API_KEY ortam değişkeni tanımlı değil.",
        )

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{GEMINI_MODEL}:generateContent?key={GEMINI_API_KEY}"
    )
    payload = {
        "systemInstruction": {
            "parts": [{"text": SYSTEM_PROMPT}],
        },
        "contents": [
            {
                "role": "user",
                "parts": [{"text": prompt_text}],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        body = resp.json()

    candidates = body.get("candidates") if isinstance(body, dict) else None
    if not candidates:
        raise HTTPException(status_code=502, detail="Gemini yanıtında aday bulunamadı.")

    parts = candidates[0].get("content", {}).get("parts", [])
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    return parse_json_object(text)


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "ollama_model": OLLAMA_MODEL,
        "gemini_model": GEMINI_MODEL,
        "gemini_configured": bool(GEMINI_API_KEY),
    }


@app.post("/extract-invoice")
async def extract_invoice(
    file: UploadFile = File(...),
    provider: Literal["ollama", "gemini"] = Form("ollama"),
) -> dict[str, Any]:
    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Boş PDF dosyası gönderildi.")

    extracted_text = extract_text_from_pdf_bytes(pdf_bytes)
    if not extracted_text:
        raise HTTPException(status_code=422, detail="PDF içinden metin okunamadı.")

    prompt_text = f"Aşağıdaki fatura metnini ayrıştır:\n\n{extracted_text[:4500]}"

    if provider == "gemini":
        raw_data = await extract_with_gemini(prompt_text)
    else:
        raw_data = await extract_with_ollama(prompt_text)

    return reconcile_totals(raw_data)


# import json
# import os
# import re
# from typing import Any

# import httpx
# import pdfplumber
# from fastapi import FastAPI, File, HTTPException, UploadFile

# app = FastAPI(title="FinoraAI Extractor", version="1.1.0")

# OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
# OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5:3b")

# SYSTEM_PROMPT = """Sen Türkiye muhasebe standartlarına (VUK, e-Fatura/e-Arşiv, TDHP) uygun fatura ayrıştırıcı bir asistansın.
# Sana verilen PDF metninden yalnızca geçerli tek bir JSON nesnesi üret. Markdown veya ek açıklama yazma.

# Tutar ve KDV kuralları (çok sütunlu tablolarda çok önemlidir):
# 1. `subtotal` (Matrah / Ara Toplam): Mal/hizmet kalemlerinin KDV hariç toplamıdır. Satır tutarları (`line_total`) toplamıyla uyumlu olmalıdır.
# 2. `vat_total` (Toplam KDV): Faturadaki toplam KDV tutarıdır (örneğin %18 veya %20 KDV tutarı).
# 3. `grand_total` (Genel Toplam): Genellikle `subtotal + vat_total` değerine eşittir. Belgede `YAZIYLA#...#` ifadesi varsa rakamsal `grand_total` ile çelişmemesine dikkat et.
# 4. Nokta binlik ayıracı (`10.000,00` -> `10000.00`), virgül ondalık ayıracıdır. Tüm tutarları ondalık sayı (`float`) olarak döndür.
# 5. Belgede açık bir ETTN (UUID formatı) yoksa `ettn` değerini `null` yap. İrsaliye numarasını ETTN sanma.
# 6. Her kalem (`lines`) için `description`, `quantity`, `unit_price`, `vat_rate`, `line_total`, `suggested_tdhp_code` ve `is_kkeg` alanlarını doldur.

# JSON şeması:
# {
#   "supplier_name": "string | null",
#   "supplier_vkn_tckn": "string | null",
#   "invoice_number": "string | null",
#   "ettn": "string | null",
#   "invoice_date": "YYYY-MM-DD | null",
#   "currency": "TRY",
#   "subtotal": 0.0,
#   "vat_total": 0.0,
#   "grand_total": 0.0,
#   "lines": [
#     {
#       "description": "string",
#       "quantity": 1.0,
#       "unit_price": 0.0,
#       "vat_rate": 20.0,
#       "line_total": 0.0,
#       "suggested_tdhp_code": "770010",
#       "is_kkeg": false
#     }
#   ]
# }
# """


# def extract_text_from_pdf_bytes(pdf_bytes: bytes) -> str:
#     import io

#     pages: list[str] = []
#     with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
#         for index, page in enumerate(pdf.pages, start=1):
#             layout_text = page.extract_text(layout=True)
#             fallback_text = page.extract_text()
#             text = (layout_text or fallback_text or "").strip()
#             if text:
#                 pages.append(f"=== SAYFA {index} ===\n{text}")
#     return "\n\n".join(pages)


# def parse_tr_number(value: Any) -> float | None:
#     if value is None or isinstance(value, bool):
#         return None
#     if isinstance(value, (int, float)):
#         return float(value)

#     s = str(value).strip()
#     if not s:
#         return None

#     # Sadece rakam, nokta, virgül ve eksi işaretini tut
#     s = re.sub(r"[^\d,.-]", "", s)
#     if not s:
#         return None

#     # Hem nokta hem virgül varsa: nokta binlik, virgül ondalık kabul edilir (10.000,00 -> 10000.00)
#     if "," in s and "." in s:
#         if s.rfind(",") > s.rfind("."):
#             s = s.replace(".", "").replace(",", ".")
#         else:
#             s = s.replace(",", "")
#     elif "," in s:
#         parts = s.split(",")
#         if len(parts[-1]) in (1, 2):
#             s = "".join(parts[:-1]).replace(".", "") + "." + parts[-1]
#         else:
#             s = s.replace(",", "")
#     elif "." in s:
#         parts = s.split(".")
#         # 10.000 veya 1.800 gibi 3 haneli binlik ayracı kontrolü
#         if len(parts) > 1 and all(len(p) == 3 for p in parts[1:]):
#             s = "".join(parts)

#     try:
#         return float(s)
#     except ValueError:
#         return None


# def reconcile_totals(data: dict[str, Any]) -> dict[str, Any]:
#     lines = data.get("lines")
#     if not isinstance(lines, list):
#         lines = []
#         data["lines"] = lines

#     computed_subtotal = 0.0
#     for line in lines:
#         if not isinstance(line, dict):
#             continue
#         qty = parse_tr_number(line.get("quantity")) or 1.0
#         unit_price = parse_tr_number(line.get("unit_price")) or 0.0
#         line_total = parse_tr_number(line.get("line_total"))

#         if line_total is None or line_total <= 0:
#             line_total = round(qty * unit_price, 2)

#         line["quantity"] = qty
#         line["unit_price"] = unit_price
#         line["line_total"] = round(line_total, 2)
#         computed_subtotal += line["line_total"]

#     computed_subtotal = round(computed_subtotal, 2)
#     subtotal = parse_tr_number(data.get("subtotal"))
#     vat_total = parse_tr_number(data.get("vat_total"))
#     grand_total = parse_tr_number(data.get("grand_total"))

#     # Kalem toplamı belirginse ve model subtotal sapmışsa kalem toplamını baz al
#     if computed_subtotal > 0 and (
#         subtotal is None or abs(subtotal - computed_subtotal) > 1.0
#     ):
#         subtotal = computed_subtotal

#     # KDV ve genel toplam tutarlılık düzeltmesi
#     if subtotal is not None and subtotal > 0:
#         if grand_total is not None and vat_total is not None:
#             if abs((subtotal + vat_total) - grand_total) > 1.0:
#                 # Örneğin subtotal=10000, grand_total=11800 ise vat_total=1800 olur
#                 if grand_total > subtotal:
#                     vat_total = round(grand_total - subtotal, 2)
#         elif grand_total is not None and grand_total >= subtotal and vat_total is None:
#             vat_total = round(grand_total - subtotal, 2)
#         elif vat_total is not None and grand_total is None:
#             grand_total = round(subtotal + vat_total, 2)

#     data["subtotal"] = subtotal if subtotal is not None else 0.0
#     data["vat_total"] = vat_total if vat_total is not None else 0.0
#     data["grand_total"] = grand_total if grand_total is not None else round(
#         (data["subtotal"] + data["vat_total"]), 2
#     )
#     return data


# @app.get("/health")
# async def health() -> dict[str, str]:
#     return {"status": "ok", "model": OLLAMA_MODEL}


# @app.post("/extract-invoice")
# async def extract_invoice(file: UploadFile = File(...)) -> dict[str, Any]:
#     content = await file.read()
#     if not content:
#         raise HTTPException(status_code=400, detail="Boş dosya gönderildi.")

#     extracted_text = extract_text_from_pdf_bytes(content)
#     if not extracted_text:
#         raise HTTPException(status_code=422, detail="PDF içinden metin okunamadı.")

#     # Çok uzun metinlerde prompt token şişmesini önlemek için ilk 4500 karakteri al
#     trimmed_text = extracted_text[:4500]

#     payload = {
#         "model": OLLAMA_MODEL,
#         "stream": False,
#         "format": "json",
#         "messages": [
#             {"role": "system", "content": SYSTEM_PROMPT},
#             {
#                 "role": "user",
#                 "content": f"Aşağıdaki fatura metnini ayrıştır:\n\n{trimmed_text}",
#             },
#         ],
#         "options": {
#             "temperature": 0.1,
#             "num_ctx": 2048,
#             "num_predict": 700,
#         },
#     }

#     async with httpx.AsyncClient(timeout=300.0) as client:
#         response = await client.post(f"{OLLAMA_BASE_URL}/api/chat", json=payload)
#         response.raise_for_status()
#         raw_body = response.json()

#     message_content = (
#         raw_body.get("message", {}).get("content", "")
#         if isinstance(raw_body, dict)
#         else ""
#     )

#     try:
#         parsed = json.loads(message_content)
#     except json.JSONDecodeError as exc:
#         raise HTTPException(
#             status_code=502,
#             detail=f"Model geçerli JSON üretmedi: {exc}",
#         ) from exc

#     if not isinstance(parsed, dict):
#         raise HTTPException(status_code=502, detail="Model yanıtı JSON nesnesi değil.")

#     return reconcile_totals(parsed)
# FinoraAI — Fatura Analiz ve Odoo ERP Aktarım Sistemi

PDF ve görsel faturalardan muhasebe verilerini çıkaran, kullanıcı doğrulamasından sonra TDHP hesap kodu ve KKEG işaretlemeleriyle **Odoo ERP** taslak alış faturası (`account.move`) oluşturan uçtan uca uygulama.

## Mimari ve Teknolojiler

* **Backend API:** .NET 9 Web API (`Controllers`, `Services`, `Models`) — analiz, mükerrer kayıt kontrolü, doğrulama, PostgreSQL kaydı ve Odoo JSON-RPC aktarımı
* **AI Extractor Servisi:** Python FastAPI + `pdfplumber` — yerel **Ollama** (`qwen2.5:3b`) veya **Gemini API** ile yapılandırılmış fatura JSON çıktısı
* **Veritabanı:** PostgreSQL — fatura kayıtları, aktarım geçmişi ve yüklenen belge meta verileri
* **Belge Depolama:** Yerel disk (`Storage/Invoices/...`) üzerinden saklama ve API üzerinden orijinal belge açma
* **Frontend:** React + TypeScript + Vite — motor seçimi (Ollama / Gemini), düzenlenebilir analiz ekranı, toast bildirimleri ve **Aktarılan Faturalar** listesi

## Temel Özellikler

* **Çift AI Motoru:** İsteğe göre yerel Ollama veya Gemini API seçimi.
* **İki Aşamalı Akış:** Önce `POST /api/Invoices/analyze` ile çıkarım ve düzenleme, ardından `POST /api/Invoices/export-to-odoo` ile Odoo taslak fatura oluşturma.
* **Muhasebe Kuralları:** VKN/TCKN doğrulaması, TDHP hesap kodu (`suggested_tdhp_code`) ve satır bazlı **KKEG** (Kanunen Kabul Edilmeyen Gider) işaretleme.
* **Kayıtlı Fatura Koruması:** Sistemde kayıtlı (ETTN veya VKN + Fatura No ile eşleşen) faturalarda salt-okunur görüntüleme ve tekrar aktarım engeli.
* **Aktarılan Faturalar & Orijinal Belge:** Aktarılan kayıtların listelenmesi ve her satırdan orijinal PDF/görsel dosyanın açılması.

## Kurulum ve Çalıştırma

1. Ana dizindeki `env.example` dosyasını `.env` olarak kopyalayıp gerekli anahtar ve bağlantı bilgilerini girin.
2. PostgreSQL, AI Extractor servisi ve Odoo servislerini ayağa kaldırın.
3. .NET 9 API projesini (`http://localhost:5130`) ve React frontend uygulamasını başlatın.
import os
import xmlrpc.client


def env_or_default(key: str, default: str) -> str:
    return os.getenv(key, default)


def main() -> None:
    url = env_or_default("ODOO_URL", "http://localhost:18069")
    db = env_or_default("ODOO_DB_NAME", "odoo_tr_db")
    username = env_or_default("ODOO_ADMIN_EMAIL", "admin")
    password = env_or_default("ODOO_ADMIN_PASSWORD", "admin")

    common = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/common")
    uid = common.authenticate(db, username, password, {})
    if not uid:
        raise RuntimeError(
            "Odoo kimlik doğrulaması başarısız. Veritabanı ve kullanıcı bilgilerini kontrol et."
        )

    models = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/object")

    # 1. Ana firma (res.company) bilgileri
    company_ids = models.execute_kw(db, uid, password, "res.company", "search", [[]])
    if company_ids:
        company_id = company_ids[0]
        models.execute_kw(
            db,
            uid,
            password,
            "res.company",
            "write",
            [
                [company_id],
                {
                    "name": "Finora Teknoloji ve Danışmanlık A.Ş.",
                    "vat": "TR1234567890",
                    "phone": "+90 224 000 00 00",
                    "email": "muhasebe@finoratr.com.tr",
                    "street": "Nilüfer OSB Mah. 101. Cad. No:12",
                    "city": "Bursa",
                },
            ],
        )
        print(f"Firma güncellendi (ID: {company_id})")

    # 2. TDHP gider ve KKEG hesapları (account.account)
    accounts_to_seed = [
        {
            "code": "770010",
            "name": "770.01 - Genel Yönetim Giderleri (Genel)",
            "account_type": "expense",
        },
        {
            "code": "770030",
            "name": "770.03 - Bilişim ve Bulut Hizmet Giderleri",
            "account_type": "expense",
        },
        {
            "code": "770020",
            "name": "770.02 - Taşıt ve Yakıt Giderleri",
            "account_type": "expense",
        },
        {
            "code": "770950",
            "name": "770.95 - Kanunen Kabul Edilmeyen Giderler (KKEG)",
            "account_type": "expense",
        },
    ]

    for acc in accounts_to_seed:
        existing = models.execute_kw(
            db,
            uid,
            password,
            "account.account",
            "search",
            [[("code", "=", acc["code"])]],
        )
        if not existing:
            acc_id = models.execute_kw(
                db,
                uid,
                password,
                "account.account",
                "create",
                [acc],
            )
            print(f"Hesap oluşturuldu: {acc['code']} (ID: {acc_id})")
        else:
            print(f"Hesap zaten mevcut: {acc['code']}")

    # 3. Örnek tedarikçi carileri (res.partner)
    vendors_to_seed = [
        {
            "name": "Bulut Bilişim Hizmetleri A.Ş.",
            "vat": "TR9876543210",
            "supplier_rank": 1,
            "customer_rank": 0,
            "country_id": False,
            "city": "İstanbul",
            "email": "efatura@bulutbilisim.com.tr",
        },
        {
            "name": "Anadolu Akaryakıt Dağıtım Ltd. Şti.",
            "vat": "TR5554443322",
            "supplier_rank": 1,
            "customer_rank": 0,
            "city": "Bursa",
            "email": "muhasebe@anadoluakaryakit.com.tr",
        },
        {
            "name": "Marmara Kırtasiye ve Ofis Malzemeleri A.Ş.",
            "vat": "TR6667778899",
            "supplier_rank": 1,
            "customer_rank": 0,
            "city": "Kocaeli",
            "email": "satis@marmarakirtasiye.com.tr",
        },
    ]

    for vendor in vendors_to_seed:
        existing = models.execute_kw(
            db,
            uid,
            password,
            "res.partner",
            "search",
            [[("vat", "=", vendor["vat"])]],
        )
        if not existing:
            partner_id = models.execute_kw(
                db,
                uid,
                password,
                "res.partner",
                "create",
                [vendor],
            )
            print(f"Tedarikçi eklendi: {vendor['name']} (ID: {partner_id})")
        else:
            print(f"Tedarikçi zaten mevcut: {vendor['name']}")


if __name__ == "__main__":
    main()
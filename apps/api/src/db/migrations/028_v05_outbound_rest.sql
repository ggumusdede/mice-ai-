-- 028: PRD v0.5 kalan kod işleri (v0.5-C). Additive only — no new tables, no deletes.
--   §20.11 yurt dışı Faz 1 kalanı: yabancı tedarikçi banka bilgisi (IBAN ülkeleri: IBAN; diğerleri: SWIFT/BIC + hesap no + banka adı /
--   adresi + alıcı), etkinlik yerel saat dilimi; §20.8 müşteri uyum uyarıları saha ekstrasında; docs/12 plan 5 haftalık "kapora önce
--   istisnaları" (finance_entries.meta.depositFirstException üzerinden okunur — ek kolon gerekmez, yalnız indeks).

-- ---------------------------------------------------------------- §20.11 yabancı banka bilgisi
ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS swift_bic text CHECK (swift_bic IS NULL OR swift_bic ~ '^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
  ADD COLUMN IF NOT EXISTS bank_account_no text CHECK (bank_account_no IS NULL OR bank_account_no ~ '^[A-Z0-9-]{4,34}$'),
  ADD COLUMN IF NOT EXISTS bank_name text CHECK (bank_name IS NULL OR length(bank_name) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS bank_address text CHECK (bank_address IS NULL OR length(bank_address) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS beneficiary_name text CHECK (beneficiary_name IS NULL OR length(beneficiary_name) BETWEEN 1 AND 200);

-- ---------------------------------------------------------------- §20.11 etkinlik yerel saati
-- NULL = the event country's default zone (packages/domain COUNTRY_TIMEZONES), else Europe/Istanbul. Business time (SLA) stays in
-- the agency zone (rules.businessHours.timezone).
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS event_timezone text CHECK (event_timezone IS NULL OR event_timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$');

-- ---------------------------------------------------------------- §20.8 müşteri uyum kuralı → saha ekstrası
ALTER TABLE field_extras
  ADD COLUMN IF NOT EXISTS compliance_warnings jsonb NOT NULL DEFAULT '[]';

-- ---------------------------------------------------------------- docs/12 plan 5: kapora önce istisnaları (haftalık liste)
CREATE INDEX IF NOT EXISTS finance_entries_deposit_first_idx
  ON finance_entries (tenant_id, ((meta->'depositFirstException'->>'at')))
  WHERE meta ? 'depositFirstException';

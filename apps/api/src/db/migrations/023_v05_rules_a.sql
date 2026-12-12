-- PRD v0.5 §20 "kurallar A" — teklif para birimi / bölünmüş teklif, kur (TCMB + banka farkı, öneri), ceza takvimi, markup rengi,
-- onay kuralları, tedarikçi akreditasyonu, kontrat fiyatı & yıllık hacim, kurumsal müşteri. Additive only: existing columns keep
-- their meaning, single-currency quotes behave exactly as before (no quote_parts rows). decisions_kind_check is NOT touched
-- (new warning cards reuse existing kinds: condition_risk / outbound_message).

-- ---------------------------------------------------------------- §20.1 / §20.2 quotes
-- split quote: one row per currency part (own rate + FX policy); quote_lines carry the part + supplier cost currency
CREATE TABLE IF NOT EXISTS quote_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  quote_id uuid NOT NULL REFERENCES quotes(id),
  part_no int NOT NULL CHECK (part_no >= 1),
  currency text NOT NULL CHECK (currency IN ('EUR','TRY','USD','GBP')),
  fx_rate numeric(18,8) NOT NULL CHECK (fx_rate > 0),
  fx_policy jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, quote_id, part_no),
  UNIQUE (tenant_id, quote_id, currency)
);
SELECT apply_standard_policies('quote_parts');

ALTER TABLE quote_lines ADD COLUMN IF NOT EXISTS part_currency text CHECK (part_currency IS NULL OR part_currency IN ('EUR','TRY','USD','GBP'));
ALTER TABLE quote_lines ADD COLUMN IF NOT EXISTS cost_currency text CHECK (cost_currency IS NULL OR cost_currency IN ('EUR','TRY','USD','GBP'));
-- why this currency / split (§20.1), +%3 suggestion shown to the salesperson (§20.2), markup reason below target (§20.4),
-- customer compliance warnings (§20.8), FX-risk alert state (§20.2 agency-risk recomputation)
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS currency_selection jsonb;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS fx_buffer_suggestion jsonb;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS markup_reason text;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS compliance_warnings jsonb NOT NULL DEFAULT '[]';
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS merged_from_split boolean NOT NULL DEFAULT false;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS fx_risk_alerted_move numeric(8,4);

-- ---------------------------------------------------------------- §20.3 structured penalty schedule
ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS penalty_schedule jsonb;
ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS penalty_schedule_status text NOT NULL DEFAULT 'none'
  CHECK (penalty_schedule_status IN ('none','proposed','verified','supplier_form'));
ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS penalty_schedule_confidence numeric(4,3);
ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS penalty_schedule_verified_by uuid REFERENCES users(id);
ALTER TABLE supplier_offers ADD COLUMN IF NOT EXISTS penalty_schedule_verified_at timestamptz;
-- the schedule is a reading / verification annotation of the offer (like verified_by), not a change of the supplier's offer: the
-- immutability guard lets only these columns change (offer content itself still needs a new version)
CREATE OR REPLACE FUNCTION offer_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text[] := ARRAY['superseded_by','verified_by','verified_at','alarmed_at','penalty_schedule','penalty_schedule_status',
                    'penalty_schedule_confidence','penalty_schedule_verified_by','penalty_schedule_verified_at'];
BEGIN
  IF (to_jsonb(NEW) - k) IS DISTINCT FROM (to_jsonb(OLD) - k) THEN
    RAISE EXCEPTION 'Tedarikçi teklifi değiştirilemez; yeni sürüm ekleyin' USING ERRCODE = 'MI004';
  END IF;
  IF OLD.superseded_by IS NOT NULL AND NEW.superseded_by IS DISTINCT FROM OLD.superseded_by THEN
    RAISE EXCEPTION 'Teklif sürümü zaten geçersiz kılınmış' USING ERRCODE = 'MI004';
  END IF;
  RETURN NEW;
END $$;
-- an AI proposal is never "verified" without a person
CREATE OR REPLACE FUNCTION penalty_schedule_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.penalty_schedule_status = 'verified' AND NEW.penalty_schedule_verified_by IS NULL THEN
    RAISE EXCEPTION 'penalty schedule can only be verified by a person' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS penalty_schedule_guard ON supplier_offers;
CREATE TRIGGER penalty_schedule_guard BEFORE INSERT OR UPDATE OF penalty_schedule_status, penalty_schedule_verified_by ON supplier_offers
  FOR EACH ROW EXECUTE FUNCTION penalty_schedule_guard();

-- ---------------------------------------------------------------- §20.5 negotiation approval (P-1 / P-2)
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_approve_negotiation boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_approve_negotiation_by uuid REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_approve_negotiation_at timestamptz;

-- §22.2: the former autonomous RFQ reminder path is removed in code (worker → fast-approval card). No DB constraint on outbox.autonomous:
-- the KVKK consent notice to guests and the internal critical-push fallback to the admin still use it ([Ürün kararı] — see docs/14).

-- ---------------------------------------------------------------- §20.6 supplier accreditation fields (missing = warning)
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tax_office text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS invoice_title text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS invoice_address text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS iban text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_email text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS signatory_name text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS signatory_title text;

-- ---------------------------------------------------------------- §20.7 yearly volume target per supplier
CREATE TABLE IF NOT EXISTS supplier_volume_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  supplier_id uuid NOT NULL REFERENCES suppliers(id),
  year int NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  target_room_nights int CHECK (target_room_nights IS NULL OR target_room_nights >= 0),
  target_turnover numeric(14,2) CHECK (target_turnover IS NULL OR target_turnover >= 0),
  currency text NOT NULL DEFAULT 'EUR' CHECK (currency IN ('EUR','TRY','USD','GBP')),
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, supplier_id, year)
);
SELECT apply_standard_policies('supplier_volume_targets');

-- ---------------------------------------------------------------- §20.8 customer documents we provide (with expiry)
CREATE TABLE IF NOT EXISTS customer_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  customer_id uuid NOT NULL REFERENCES customers(id),
  kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('ethics','nda','tax_plate','other')),
  title text NOT NULL,
  valid_until date,
  file_name text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  warned_stage text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customer_documents_customer ON customer_documents (tenant_id, customer_id);
SELECT apply_standard_policies('customer_documents');

SELECT apply_tenant_foreign_keys();

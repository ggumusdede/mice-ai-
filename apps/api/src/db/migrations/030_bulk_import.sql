-- 030 v0.6 kuruluş veri yükü (≈ 20.000 kayıt; PRD v0.5 §23 Q15, docs/12 madde 6, docs/14 §15 / §15a) — additive only.
--
-- * contacts: business contacts (kişiler) of suppliers / venues / customer companies. NOT guests: no event / rooming data,
--   never sent to the model. Stored like the existing business-contact fields (suppliers.contact_*, customers.contacts) —
--   plain columns, tenant-isolated (FORCE RLS), audited; KVKK source + legal basis per row ([Doğrulanmalı: avukat]).
--   Never deleted: status active | passive | merged (merged_into → the surviving contact).
-- * customers: company card fields used by the "firma" template and duplicate detection (city, phone, e-mail, web site).
-- * import_rows: the human "birleştir / ayrı tut" decision on a duplicate proposal (dup_*), committed_action 'merged'.
-- * import_files: entity 'contacts'.

CREATE TABLE contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 200),
  job_title text CHECK (job_title IS NULL OR length(job_title) <= 200),
  email text CHECK (email IS NULL OR (email = lower(email) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
  mobile text CHECK (mobile IS NULL OR mobile ~ '^\+[1-9][0-9]{6,14}$'),
  supplier_id uuid REFERENCES suppliers(id),
  customer_id uuid REFERENCES customers(id),
  organization_name text CHECK (organization_name IS NULL OR length(organization_name) <= 300),
  city text,
  notes text CHECK (notes IS NULL OR length(notes) <= 2000),
  source text CHECK (source IS NULL OR length(source) <= 200),
  legal_basis text NOT NULL DEFAULT 'legitimate_interest'
    CHECK (legal_basis IN ('legitimate_interest', 'explicit_consent', 'contract', 'made_public')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'passive', 'merged')),
  merged_into uuid REFERENCES contacts(id),
  merged_at timestamptz,
  merged_by uuid REFERENCES users(id),
  import_batch_id uuid REFERENCES import_batches(id),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (supplier_id IS NULL OR customer_id IS NULL),
  CHECK (merged_into IS NULL OR merged_into <> id),
  CHECK ((status = 'merged') = (merged_into IS NOT NULL)),
  CHECK (status <> 'merged' OR (merged_at IS NOT NULL AND merged_by IS NOT NULL))
);
CREATE INDEX contacts_email ON contacts (tenant_id, email) WHERE email IS NOT NULL;
CREATE INDEX contacts_supplier ON contacts (tenant_id, supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX contacts_customer ON contacts (tenant_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX contacts_batch ON contacts (import_batch_id) WHERE import_batch_id IS NOT NULL;
SELECT apply_standard_policies('contacts');
CREATE TRIGGER touch_updated_at BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS website text;

ALTER TABLE import_files DROP CONSTRAINT IF EXISTS import_files_entity_check;
ALTER TABLE import_files ADD CONSTRAINT import_files_entity_check
  CHECK (entity IN ('suppliers', 'customers', 'projects', 'service_lines', 'price_points', 'channel_prices', 'finance_movements', 'contacts'));

ALTER TABLE import_rows
  ADD COLUMN IF NOT EXISTS dup_decision text CHECK (dup_decision IN ('merge', 'separate')),
  ADD COLUMN IF NOT EXISTS dup_target jsonb,
  ADD COLUMN IF NOT EXISTS dup_decided_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS dup_decided_at timestamptz;
ALTER TABLE import_rows ADD CONSTRAINT import_rows_dup_decided
  CHECK (dup_decision IS NULL OR (dup_decided_by IS NOT NULL AND dup_decided_at IS NOT NULL));
ALTER TABLE import_rows ADD CONSTRAINT import_rows_dup_merge_target
  CHECK (dup_decision IS DISTINCT FROM 'merge' OR dup_target IS NOT NULL);
ALTER TABLE import_rows DROP CONSTRAINT IF EXISTS import_rows_committed_action_check;
ALTER TABLE import_rows ADD CONSTRAINT import_rows_committed_action_check
  CHECK (committed_action IN ('created', 'linked', 'merged'));
CREATE INDEX IF NOT EXISTS import_rows_batch_status ON import_rows (batch_id, status);

SELECT apply_tenant_foreign_keys();

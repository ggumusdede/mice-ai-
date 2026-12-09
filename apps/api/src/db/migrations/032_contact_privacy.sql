-- 032 v0.6 K-1 (ürün sahibi kararı 09.12.2026, docs/12 K-1): iş kişisi iletişim verisinin gizliliği — additive only.
--
--   "Admin herkesi görebilir, çalışan verileri toplu şekilde izinsiz göremez, indirilmez, kopyalayamaz, veriler şifresiz
--    saklanır, müşteri verileri şifrelidir. Tedarikçi verileri şifresizdir."
--
-- 1. Customer contact data encrypted at rest (pgcrypto, guest-PII `*_enc` pattern; key derived from GUEST_DATA_KEY in the API,
--    never stored): customers.email / phone / contacts[].email|phone → *_enc; contacts of customer companies (and unlinked
--    contacts — temkinli) email / phone / mobile / notes → *_enc. Supplier contacts stay plain.
--    `pii_bidx` = blind index (HMAC-SHA256 of the normalized e-mail / phone / company domain, key derived in the API) for exact
--    search and duplicate detection without decrypting.
--    Existing plain values are encrypted and NULLed by the backfill that `migrate` runs right after this file
--    (src/db/pii-backfill.ts — it needs the key, which SQL never sees). The CHECKs below are NOT VALID until that backfill
--    validates them; from now on every new / updated row must already be encrypted.
-- 2. users.bulk_data_access_*: admin-granted, time-limited "toplu veri erişimi" (export of contact / customer / supplier lists).
-- 3. contact_access_log: append-only "Göster" / export / grant record (who, what, when) — the daily reveal limit counts it.
-- 4. audit_log never keeps plaintext of encrypted customer contact fields (audit_redact / audit_row extended), nor the import
--    staging rows of customer / contact files.

-- ---------------------------------------------------------------- 1. encrypted columns + blind index
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS email_enc bytea,
  ADD COLUMN IF NOT EXISTS phone_enc bytea,
  -- full contacts array [{name, title?, email?, phone?}] encrypted; `contacts` keeps only {name, title} (names stay searchable)
  ADD COLUMN IF NOT EXISTS contacts_enc bytea,
  ADD COLUMN IF NOT EXISTS pii_bidx text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS customers_pii_bidx ON customers USING gin (pii_bidx);

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS email_enc bytea,
  ADD COLUMN IF NOT EXISTS phone_enc bytea,
  ADD COLUMN IF NOT EXISTS mobile_enc bytea,
  ADD COLUMN IF NOT EXISTS notes_enc bytea,
  ADD COLUMN IF NOT EXISTS pii_bidx text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS contacts_pii_bidx ON contacts USING gin (pii_bidx);

-- DB guard: no plaintext customer contact data in new / updated rows (validated by the backfill)
ALTER TABLE customers ADD CONSTRAINT customers_contact_pii_encrypted CHECK (
  email IS NULL AND phone IS NULL
  AND NOT jsonb_path_exists(COALESCE(contacts, '[]'::jsonb), '$[*] ? (exists(@.email) || exists(@.phone))')
) NOT VALID;
ALTER TABLE contacts ADD CONSTRAINT contacts_customer_pii_encrypted CHECK (
  supplier_id IS NOT NULL OR (email IS NULL AND phone IS NULL AND mobile IS NULL AND notes IS NULL)
) NOT VALID;

-- server-side decryption helper (the key is always a bind parameter; legacy rows without contacts_enc return the plain array)
CREATE OR REPLACE FUNCTION customer_contacts_dec(p_enc bytea, p_plain jsonb, p_key text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_enc IS NULL THEN COALESCE(p_plain, '[]'::jsonb) ELSE pgp_sym_decrypt(p_enc, p_key)::jsonb END
$$;

-- ---------------------------------------------------------------- 2. bulk data access grant (P-2 pattern: admin sets a user field)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS bulk_data_access_until timestamptz,
  ADD COLUMN IF NOT EXISTS bulk_data_access_by uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS bulk_data_access_at timestamptz;

-- ---------------------------------------------------------------- 3. access log (append-only)
CREATE TABLE contact_access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('reveal', 'export', 'grant', 'revoke')),
  record_kind text CHECK (record_kind IN ('customer', 'supplier', 'contact')),
  record_id uuid,
  -- export: number of rows; reveal: NULL
  row_count integer,
  -- which fields / list / grant end — never the values themselves
  detail jsonb NOT NULL DEFAULT '{}',
  -- true when the reveal counted toward the daily limit (non-admin, record not in the user's own project)
  counted boolean NOT NULL DEFAULT false,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contact_access_log_user_day ON contact_access_log (tenant_id, user_id, at) WHERE action = 'reveal' AND counted;
SELECT apply_standard_policies('contact_access_log');
CREATE TRIGGER no_update BEFORE UPDATE ON contact_access_log FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- ---------------------------------------------------------------- 4. audit redaction
-- Never copied into audit_log: secrets, blobs, every encrypted column (*_enc), blind indexes, and the e-mail / phone of the
-- customer contacts array (names stay so the audit still says who was added).
CREATE OR REPLACE FUNCTION audit_redact(p_row jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_row IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(jsonb_object_agg(e.k, e.v), '{}'::jsonb) INTO v
    FROM jsonb_each(p_row) AS e(k, v)
   WHERE e.k <> ALL (ARRAY['password_hash','token_hash','public_token_hash','file_data','data','public_key','challenge',
                           'raw_text','source_text','pii_bidx'])
     AND right(e.k, 4) <> '_enc';
  IF p_row ? 'full_name_enc' THEN v := v || jsonb_build_object('pii', '[encrypted]'); END IF;
  IF jsonb_typeof(p_row -> 'contacts') = 'array' THEN
    v := jsonb_set(v, '{contacts}', COALESCE((SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'email' - 'phone' ELSE x END)
                                                FROM jsonb_array_elements(p_row -> 'contacts') x), '[]'::jsonb));
  END IF;
  IF p_row ? 'pii_bidx' THEN v := v || jsonb_build_object('contact_pii', '[encrypted]'); END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION audit_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_after jsonb := to_jsonb(NEW);
  v_before jsonb;
  v_project uuid;
  v_strip text[] := ARRAY[]::text[];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_before := to_jsonb(OLD);
    IF (v_before - 'updated_at') = (v_after - 'updated_at') THEN RETURN NEW; END IF;
  END IF;
  -- 007: outbox recipient / body never copied
  IF TG_TABLE_NAME = 'outbox' THEN v_strip := ARRAY['to_address','body','reply_to']; END IF;
  -- 032 K-1: legacy plain customer contact columns (only the backfill's before-image still carries them)
  IF TG_TABLE_NAME = 'customers' THEN v_strip := ARRAY['email','phone']; END IF;
  -- 032 K-1: customer / unlinked contacts (supplier contacts are plain by decision and stay audited as they are)
  IF TG_TABLE_NAME = 'contacts' AND ((v_after->>'supplier_id') IS NULL OR (v_before IS NOT NULL AND (v_before->>'supplier_id') IS NULL)) THEN
    v_strip := ARRAY['email','phone','mobile','notes'];
  END IF;
  -- 032 K-1: staging rows of customer / contact files hold the uploaded plaintext — no copy in the append-only log
  IF TG_TABLE_NAME = 'import_rows' AND (v_after->>'entity') IN ('customers', 'contacts') THEN
    v_strip := ARRAY['raw','input','natural_key','resolved','issues','dup_target'];
  END IF;
  v_project := CASE WHEN TG_TABLE_NAME = 'projects' THEN (v_after->>'id')::uuid
                    ELSE NULLIF(v_after->>'project_id', '')::uuid END;
  INSERT INTO audit_log (tenant_id, actor_type, actor_id, entity, entity_id, project_id, action, before, after, device)
  VALUES (NULLIF(v_after->>'tenant_id', '')::uuid, app_actor_type(), app_user_id(), TG_TABLE_NAME, v_after->>'id',
          v_project, lower(TG_OP), audit_redact(v_before - v_strip), audit_redact(v_after - v_strip),
          NULLIF(current_setting('app.device', true), ''));
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- staleness: the one-time re-encryption is not a data change
CREATE OR REPLACE FUNCTION propagate_customer_staleness() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  IF (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
  -- 032 K-1 backfill (pii-backfill.ts) only moves existing values into encrypted columns: documents stay valid
  IF current_setting('app.pii_migration', true) = 'on' THEN RETURN NEW; END IF;
  FOR p IN SELECT id FROM projects WHERE customer_id = NEW.id AND tenant_id = NEW.tenant_id LOOP
    PERFORM mark_documents_stale(NEW.tenant_id, p.id, 'customer', NEW.id, 'customer değişti');
  END LOOP;
  RETURN NEW;
END $$;

SELECT apply_tenant_foreign_keys();

-- 033 v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı] "Mevcut kayıtları birleştirme") — additive only.
--
-- Two records of the same kind that are BOTH already in the database (contact / customer / supplier) are merged by the human
-- admin. Nothing is deleted (ana çatı 3): the merged record keeps its row and gets a marker (contacts: status 'merged' +
-- merged_into, already in 030; customers / suppliers: merged_into / merged_at / merged_by below — their own status values are
-- untouched so an undo restores them exactly). History stays the single source of truth (ana çatı 4): closed / historical
-- projects, documents, offers, contracts and payments keep pointing at the merged record; only open projects move, and only when
-- the admin asks ("açık projeleri de taşı"). Every merge is one append-only `record_merges` row (+ audit_log through triggers).
--
-- AI never merges (ai-authority `record_merge` = forbidden): the merge marker can only be set / cleared by a human actor.

-- ---------------------------------------------------------------- 1. merge marker on customers / suppliers
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES customers(id),
  ADD COLUMN IF NOT EXISTS merged_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_by uuid REFERENCES users(id);
ALTER TABLE customers ADD CONSTRAINT customers_merge_marker CHECK (
  (merged_into IS NULL) = (merged_at IS NULL) AND (merged_into IS NULL) = (merged_by IS NULL) AND (merged_into IS NULL OR merged_into <> id));
CREATE INDEX IF NOT EXISTS customers_merged_into ON customers (tenant_id, merged_into) WHERE merged_into IS NOT NULL;

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS merged_into uuid REFERENCES suppliers(id),
  ADD COLUMN IF NOT EXISTS merged_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_by uuid REFERENCES users(id);
ALTER TABLE suppliers ADD CONSTRAINT suppliers_merge_marker CHECK (
  (merged_into IS NULL) = (merged_at IS NULL) AND (merged_into IS NULL) = (merged_by IS NULL) AND (merged_into IS NULL OR merged_into <> id));
CREATE INDEX IF NOT EXISTS suppliers_merged_into ON suppliers (tenant_id, merged_into) WHERE merged_into IS NOT NULL;

CREATE INDEX IF NOT EXISTS contacts_merged_into ON contacts (tenant_id, merged_into) WHERE merged_into IS NOT NULL;

-- ---------------------------------------------------------------- 2. DB guard: only a human sets / clears a merge (§6 yasak listesi)
CREATE OR REPLACE FUNCTION record_merge_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_chain boolean;
BEGIN
  IF NEW.merged_into IS DISTINCT FROM OLD.merged_into AND app_actor_type() <> 'user' THEN
    RAISE EXCEPTION 'Kayıt birleştirme yalnızca yönetici (insan) tarafından yapılır' USING ERRCODE = 'MI006';
  END IF;
  -- a record merged into another one is never itself a merge target (no chains: lookups resolve in one step)
  IF NEW.merged_into IS NOT NULL AND NEW.merged_into IS DISTINCT FROM OLD.merged_into THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1 AND merged_into IS NOT NULL)', TG_TABLE_NAME) INTO v_chain USING NEW.merged_into;
    IF v_chain THEN
      RAISE EXCEPTION 'Hedef kayıt zaten başka bir kayda birleştirilmiş' USING ERRCODE = 'MI006';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS record_merge_guard ON customers;
CREATE TRIGGER record_merge_guard BEFORE UPDATE ON customers FOR EACH ROW EXECUTE FUNCTION record_merge_guard();
DROP TRIGGER IF EXISTS record_merge_guard ON suppliers;
CREATE TRIGGER record_merge_guard BEFORE UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION record_merge_guard();
DROP TRIGGER IF EXISTS record_merge_guard ON contacts;
CREATE TRIGGER record_merge_guard BEFORE UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION record_merge_guard();

-- ---------------------------------------------------------------- 3. merge log (append-only except the undo stamp)
CREATE TABLE record_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('contact', 'customer', 'supplier')),
  survivor_id uuid NOT NULL,
  merged_id uuid NOT NULL,
  -- names of the changed survivor fields and the per-field choices — never the values (customer contact data is encrypted)
  changed_fields text[] NOT NULL DEFAULT '{}',
  choices jsonb NOT NULL DEFAULT '{}',
  move_open_projects boolean NOT NULL DEFAULT false,
  move_contacts boolean NOT NULL DEFAULT false,
  -- what was repointed to the survivor ({ "projects": 2, "contacts": 1 }); > 0 → no undo
  repointed jsonb NOT NULL DEFAULT '{}',
  repointed_total integer NOT NULL DEFAULT 0 CHECK (repointed_total >= 0),
  stale_documents integer NOT NULL DEFAULT 0,
  -- contact: status before the merge (active / passive) so an undo restores it
  previous_status text,
  merged_by uuid NOT NULL REFERENCES users(id),
  merged_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz,
  undone_by uuid REFERENCES users(id),
  CHECK (survivor_id <> merged_id),
  CHECK ((undone_at IS NULL) = (undone_by IS NULL)),
  CHECK (undone_at IS NULL OR repointed_total = 0)
);
CREATE INDEX record_merges_merged ON record_merges (tenant_id, kind, merged_id);
CREATE INDEX record_merges_survivor ON record_merges (tenant_id, kind, survivor_id);
SELECT apply_standard_policies('record_merges');

CREATE OR REPLACE FUNCTION record_merges_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app_actor_type() <> 'user' THEN
    RAISE EXCEPTION 'Kayıt birleştirme yalnızca yönetici (insan) tarafından yapılır' USING ERRCODE = 'MI006';
  END IF;
  IF TG_OP = 'UPDATE' AND ((to_jsonb(NEW) - 'undone_at' - 'undone_by') <> (to_jsonb(OLD) - 'undone_at' - 'undone_by') OR OLD.undone_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Birleştirme kaydı değiştirilemez (yalnız bir kez geri alınabilir)' USING ERRCODE = 'MI001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_merges_guard BEFORE INSERT OR UPDATE ON record_merges FOR EACH ROW EXECUTE FUNCTION record_merges_guard();

-- "ayrı kayıtlar": a suggested pair the admin marked as two different records (leaves the "Olası mükerrerler" list)
CREATE TABLE duplicate_dismissals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('contact', 'customer', 'supplier')),
  a_id uuid NOT NULL,
  b_id uuid NOT NULL,
  dismissed_by uuid NOT NULL REFERENCES users(id),
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (a_id < b_id),
  UNIQUE (tenant_id, kind, a_id, b_id)
);
SELECT apply_standard_policies('duplicate_dismissals');
CREATE TRIGGER no_update BEFORE UPDATE ON duplicate_dismissals FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- ---------------------------------------------------------------- 4. staleness: the merge marker itself is not a data change
-- Marking a customer merged (or undoing it) changes nothing a document shows: its projects' documents stay as they are
-- (history untouched). A survivor whose fields change still marks its documents stale as before.
CREATE OR REPLACE FUNCTION propagate_customer_staleness() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;
BEGIN
  IF (to_jsonb(NEW) - 'updated_at' - 'merged_into' - 'merged_at' - 'merged_by')
     = (to_jsonb(OLD) - 'updated_at' - 'merged_into' - 'merged_at' - 'merged_by') THEN RETURN NEW; END IF;
  -- 032 K-1 backfill (pii-backfill.ts) only moves existing values into encrypted columns: documents stay valid
  IF current_setting('app.pii_migration', true) = 'on' THEN RETURN NEW; END IF;
  FOR p IN SELECT id FROM projects WHERE customer_id = NEW.id AND tenant_id = NEW.tenant_id LOOP
    PERFORM mark_documents_stale(NEW.tenant_id, p.id, 'customer', NEW.id, 'customer değişti');
  END LOOP;
  RETURN NEW;
END $$;

SELECT apply_tenant_foreign_keys();

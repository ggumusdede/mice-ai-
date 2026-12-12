-- v0.6 record merge — close the API gap: a customer / supplier that has been merged into another record cannot be used for
-- NEW work (new project, project switched to it, new RFQ). Pickers already hide merged records; this is the DB-level backstop.
-- History is untouched: existing rows keep pointing at the merged record (single source of truth, ana çatı 4).
CREATE OR REPLACE FUNCTION forbid_merged_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_target uuid; v_merged boolean;
BEGIN
  IF TG_TABLE_NAME = 'projects' THEN
    IF TG_OP = 'UPDATE' AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id THEN RETURN NEW; END IF;
    v_target := NEW.customer_id;
    IF v_target IS NULL THEN RETURN NEW; END IF;
    SELECT merged_into IS NOT NULL INTO v_merged FROM customers WHERE id = v_target;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.supplier_id IS NOT DISTINCT FROM OLD.supplier_id THEN RETURN NEW; END IF;
    v_target := NEW.supplier_id;
    IF v_target IS NULL THEN RETURN NEW; END IF;
    SELECT merged_into IS NOT NULL INTO v_merged FROM suppliers WHERE id = v_target;
  END IF;
  IF coalesce(v_merged, false) THEN
    RAISE EXCEPTION 'Bu kayıt başka bir kayda birleştirilmiş; lütfen birleştirilen (kalan) kaydı seçin' USING ERRCODE = 'MI007';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS forbid_merged_reference ON projects;
CREATE TRIGGER forbid_merged_reference BEFORE INSERT OR UPDATE OF customer_id ON projects
  FOR EACH ROW EXECUTE FUNCTION forbid_merged_reference();
DROP TRIGGER IF EXISTS forbid_merged_reference ON rfqs;
CREATE TRIGGER forbid_merged_reference BEFORE INSERT OR UPDATE OF supplier_id ON rfqs
  FOR EACH ROW EXECUTE FUNCTION forbid_merged_reference();

-- 031: bilingual UI / documents (v0.6, owner decision L-1). Additive only.
--   1. users.ui_language: the user's UI language ('tr' default | 'en'); the web app also keeps it in localStorage.
--   2. projects.document_language: language of the customer-facing documents (quote PDF). NULL = follow the customer's
--      preferred language (customers.rules.preferredLanguage); anything but 'en' renders Turkish.
--   3. Changing the document language marks existing documents stale (regenerate before sending), like any data change.
ALTER TABLE users ADD COLUMN IF NOT EXISTS ui_language text NOT NULL DEFAULT 'tr' CHECK (ui_language IN ('tr', 'en'));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS document_language text CHECK (document_language IS NULL OR document_language IN ('tr', 'en'));

DROP TRIGGER IF EXISTS propagate_staleness_language ON projects;
CREATE TRIGGER propagate_staleness_language AFTER UPDATE ON projects FOR EACH ROW
  WHEN (OLD.document_language IS DISTINCT FROM NEW.document_language)
  EXECUTE FUNCTION propagate_staleness('project', 'id', 'document_language');

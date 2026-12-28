-- 025: PRD v0.5 "kurallar B" — prim paneli (§20.9), etkinlik sonrası (§20.10), yurt dışı + program (§20.11),
-- mali müşavir salt okuma rolü (§20.13). Additive only; every new table: apply_standard_policies + apply_tenant_foreign_keys.

-- ---------------------------------------------------------------- §20.13 mali müşavir (accountant) role
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin','clerk_sales','clerk_ops','field','finance','signatory','accountant'));

-- Role of the acting staff user (NULL for system / supplier / customer actors). SECURITY DEFINER: users is RLS-protected.
CREATE OR REPLACE FUNCTION app_user_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.role FROM users u
   WHERE app_actor_type() = 'user' AND u.id::text = app_user_id() AND u.tenant_id = app_tenant_id()
$$;
REVOKE ALL ON FUNCTION app_user_role() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_user_role() TO mice_app;

-- Access audit for read-only roles (every accountant request, allowed or refused, leaves an append-only audit_log row).
-- Only entity 'access' and actions 'read' / 'denied' can be written this way.
CREATE OR REPLACE FUNCTION log_access(p_entity_id text, p_action text, p_detail jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_action NOT IN ('read', 'denied') THEN RAISE EXCEPTION 'log_access: invalid action' USING ERRCODE = 'MI006'; END IF;
  IF app_tenant_id() IS NULL OR app_actor_type() <> 'user' THEN RAISE EXCEPTION 'log_access: no user context' USING ERRCODE = 'MI006'; END IF;
  INSERT INTO audit_log (tenant_id, actor_type, actor_id, entity, entity_id, project_id, action, before, after, device)
  VALUES (app_tenant_id(), 'user', app_user_id(), 'access', left(p_entity_id, 300), NULL, p_action, NULL, p_detail,
          NULLIF(current_setting('app.device', true), ''));
END $$;
REVOKE ALL ON FUNCTION log_access(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION log_access(text, text, jsonb) TO mice_app;

-- ---------------------------------------------------------------- §20.9 prim
CREATE TABLE bonus_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  name text NOT NULL,
  rate numeric(6,4) NOT NULL CHECK (rate >= 0 AND rate <= 1),
  basis text NOT NULL DEFAULT 'collected_realized_profit' CHECK (basis = 'collected_realized_profit'),
  min_project_profit numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_project_profit >= 0),
  active boolean NOT NULL DEFAULT true,
  note text,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now()
);
CREATE UNIQUE INDEX bonus_rules_one_active ON bonus_rules (tenant_id) WHERE active;
SELECT apply_standard_policies('bonus_rules');

CREATE TABLE project_bonus_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  share_pct numeric(5,2) NOT NULL CHECK (share_pct >= 0 AND share_pct <= 100),
  set_by uuid REFERENCES users(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now(),
  UNIQUE (tenant_id, project_id, user_id)
);
SELECT apply_standard_policies('project_bonus_shares');

-- Final decisions. Append-only: never updated (forbid_update) and never deleted (standard policy). One approval per person/project.
CREATE TABLE bonus_awards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  user_id uuid NOT NULL REFERENCES users(id),
  rule_id uuid REFERENCES bonus_rules(id),
  decision text NOT NULL CHECK (decision IN ('approved', 'declined')),
  base_amount numeric(14,2) NOT NULL,
  currency text NOT NULL CHECK (currency IN ('EUR','TRY','USD','GBP')),
  share_pct numeric(5,2) NOT NULL,
  rate numeric(6,4) NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  collected_ratio numeric(6,4) NOT NULL,
  note text,
  decided_by uuid NOT NULL REFERENCES users(id),
  decided_at timestamptz NOT NULL,
  biometric_method text,
  created_at timestamptz NOT NULL DEFAULT app_now()
);
CREATE UNIQUE INDEX bonus_awards_one_approved ON bonus_awards (tenant_id, project_id, user_id) WHERE decision = 'approved';
SELECT apply_standard_policies('bonus_awards');
CREATE TRIGGER no_update BEFORE UPDATE ON bonus_awards FOR EACH ROW EXECUTE FUNCTION forbid_update();

-- Visibility in the database itself: a staff user who is not admin / accountant sees no bonus row (system jobs unaffected);
-- only the admin writes. The accountant's transactions are additionally READ ONLY (withUserCtx).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bonus_rules', 'project_bonus_shares', 'bonus_awards'] LOOP
    EXECUTE format('CREATE POLICY bonus_read ON %I AS RESTRICTIVE FOR SELECT USING (app_actor_type() <> ''user'' OR app_user_role() IN (''admin'', ''accountant''))', t);
    EXECUTE format('CREATE POLICY bonus_insert ON %I AS RESTRICTIVE FOR INSERT WITH CHECK (app_actor_type() <> ''user'' OR app_user_role() = ''admin'')', t);
    EXECUTE format('CREATE POLICY bonus_update ON %I AS RESTRICTIVE FOR UPDATE USING (app_actor_type() <> ''user'' OR app_user_role() = ''admin'')', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- §20.10 etkinlik sonrası
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS recurring boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recurrence_months integer CHECK (recurrence_months IS NULL OR recurrence_months BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS recurring_reminded_for date,
  ADD COLUMN IF NOT EXISTS post_event_thanks_at timestamptz,
  -- §20.11 outbound: country of the event (ISO 3166-1 alpha-2)
  ADD COLUMN IF NOT EXISTS event_country text NOT NULL DEFAULT 'TR' CHECK (event_country ~ '^[A-Z]{2}$');

ALTER TABLE guests
  ADD COLUMN IF NOT EXISTS checked_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_in_by uuid REFERENCES users(id);

CREATE TABLE event_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  uploaded_by uuid REFERENCES users(id),
  file_name text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size integer NOT NULL CHECK (size > 0 AND size <= 8388608),
  -- `data` is never copied into audit_log (audit_redact)
  data bytea NOT NULL,
  caption text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now()
);
CREATE INDEX event_photos_project ON event_photos (tenant_id, project_id, created_at);
SELECT apply_standard_policies('event_photos');

CREATE TABLE event_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded')),
  summary text NOT NULL,
  content jsonb NOT NULL DEFAULT '{}',
  ai_generated boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES users(id),
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now(),
  UNIQUE (tenant_id, project_id, version),
  CHECK (status <> 'approved' OR approved_by IS NOT NULL)
);
SELECT apply_standard_policies('event_reports');
-- an approved report is final (a new version supersedes it)
CREATE OR REPLACE FUNCTION event_report_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'approved' AND (NEW.status <> 'superseded' OR NEW.summary IS DISTINCT FROM OLD.summary OR NEW.content IS DISTINCT FROM OLD.content) THEN
    RAISE EXCEPTION 'Onaylanmış etkinlik raporu değiştirilemez' USING ERRCODE = 'MI001';
  END IF;
  IF OLD.status = 'superseded' THEN RAISE EXCEPTION 'Eski rapor sürümü değiştirilemez' USING ERRCODE = 'MI001'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_report_lock BEFORE UPDATE ON event_reports FOR EACH ROW EXECUTE FUNCTION event_report_lock();

-- ---------------------------------------------------------------- §20.11 yurt dışı tedarikçi
ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'TR' CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN IF NOT EXISTS foreign_tax_id text CHECK (foreign_tax_id IS NULL OR length(foreign_tax_id) BETWEEN 2 AND 40);

-- ---------------------------------------------------------------- §20.11 etkinlik programı (saat saat akış + konuşmacılar)
CREATE TABLE program_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  full_name text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 200),
  role text NOT NULL DEFAULT 'speaker' CHECK (role IN ('speaker', 'moderator', 'host', 'other')),
  organisation text,
  title text,
  travel_item_id uuid REFERENCES service_items(id),
  accommodation_item_id uuid REFERENCES service_items(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now()
);
SELECT apply_standard_policies('program_people');

CREATE TABLE program_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  project_id uuid NOT NULL REFERENCES projects(id),
  day date NOT NULL,
  starts_at time NOT NULL,
  ends_at time NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  room text,
  description text,
  -- program_people ids of the same project (validated by the service)
  person_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT app_now(),
  updated_at timestamptz NOT NULL DEFAULT app_now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX program_sessions_project ON program_sessions (tenant_id, project_id, day, starts_at);
SELECT apply_standard_policies('program_sessions');

-- single source of truth (ana çatı 4): any programme change marks the project's program document stale
CREATE OR REPLACE FUNCTION program_staleness() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
  UPDATE documents d SET status = 'stale', stale_reason = format('program değişti (%s)', CASE TG_TABLE_NAME WHEN 'program_sessions' THEN 'oturum' ELSE 'konuşmacı' END), stale_at = now()
   WHERE d.tenant_id = NEW.tenant_id AND d.project_id = NEW.project_id AND d.kind = 'program' AND d.status <> 'stale' AND d.superseded_by IS NULL;
  RETURN NEW;
END $$;
CREATE TRIGGER program_staleness AFTER INSERT OR UPDATE ON program_sessions FOR EACH ROW EXECUTE FUNCTION program_staleness();
CREATE TRIGGER program_staleness AFTER INSERT OR UPDATE ON program_people FOR EACH ROW EXECUTE FUNCTION program_staleness();

-- ---------------------------------------------------------------- §20.13 SSO one-time login codes
-- After the IdP callback the browser / app receives a short-lived one-time code (never the session token in a URL); it is
-- exchanged with the PKCE verifier the client generated (RFC 7636 between our app and our API). Hash only.
CREATE TABLE sso_login_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft')),
  token_hash text NOT NULL UNIQUE,
  client_challenge text NOT NULL,
  client text NOT NULL DEFAULT 'web' CHECK (client IN ('web', 'mobile')),
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT app_now()
);
SELECT apply_standard_policies('sso_login_codes');
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_sso_provider text CHECK (last_sso_provider IS NULL OR last_sso_provider IN ('google', 'microsoft'));

SELECT apply_tenant_foreign_keys();

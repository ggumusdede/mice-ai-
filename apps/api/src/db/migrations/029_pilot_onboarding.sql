-- 029: pilot onboarding (docs/15 §9). Additive only.
--   1. user_invites: single-use, expiring staff invite / first-admin setup links. Only the SHA-256 of the token is stored
--      (like public tokens); an invited user stays inactive (users.active = false, unusable password hash) until accepted.
--   2. resolve_user_invite(): token hash → tenant + invite BEFORE the tenant is known (SECURITY DEFINER, like
--      resolve_public_token); everything afterwards runs under RLS in withTenant().
--   3. worker_heartbeats: the worker writes its last successful pass per tenant (tenant_id + RLS like every table);
--      /api/ready and /api/health/worker report a stale worker (worker_last_run(), SECURITY DEFINER, newest timestamp only).

-- ---------------------------------------------------------------- 1. invites
CREATE TABLE IF NOT EXISTS user_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  purpose text NOT NULL DEFAULT 'invite' CHECK (purpose IN ('invite', 'bootstrap')),
  -- NULL for the bootstrap (first admin, created by the operator's command)
  created_by uuid REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_via text CHECK (accepted_via IS NULL OR accepted_via IN ('password', 'google', 'microsoft')),
  -- a newer invite for the same user, or the admin withdrew it
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX IF NOT EXISTS user_invites_user_idx ON user_invites (tenant_id, user_id) WHERE accepted_at IS NULL AND revoked_at IS NULL;
SELECT apply_standard_policies('user_invites');
SELECT apply_tenant_foreign_keys();

-- single use: once accepted or revoked an invite never becomes usable again
CREATE OR REPLACE FUNCTION user_invite_single_use() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.accepted_at IS NOT NULL OR OLD.revoked_at IS NOT NULL)
     AND (NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
          OR NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.expires_at IS DISTINCT FROM OLD.expires_at) THEN
    RAISE EXCEPTION 'invite already used or revoked' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.token_hash IS DISTINCT FROM OLD.token_hash OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'invite token / user cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_invite_single_use ON user_invites;
CREATE TRIGGER user_invite_single_use BEFORE UPDATE ON user_invites FOR EACH ROW EXECUTE FUNCTION user_invite_single_use();

-- ---------------------------------------------------------------- 2. resolver
CREATE OR REPLACE FUNCTION resolve_user_invite(p_hash text)
RETURNS TABLE (tenant_id uuid, invite_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.tenant_id, i.id FROM user_invites i JOIN tenants t ON t.id = i.tenant_id AND t.status = 'active'
   WHERE i.token_hash = p_hash
$$;
REVOKE ALL ON FUNCTION resolve_user_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_user_invite(text) TO mice_app;

-- ---------------------------------------------------------------- 3. worker heartbeat
-- One row per tenant, written at the end of the worker's pass for that tenant (inside the tenant's own transaction → a failed
-- pass leaves the old timestamp). worker_last_run() gives /api/ready the newest pass across tenants (no tenant data leaves).
CREATE TABLE IF NOT EXISTS worker_heartbeats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id),
  last_run_at timestamptz NOT NULL,
  instance text CHECK (instance IS NULL OR length(instance) <= 200),
  actions integer NOT NULL DEFAULT 0 CHECK (actions >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT apply_standard_policies('worker_heartbeats', false);
SELECT apply_tenant_foreign_keys();

CREATE OR REPLACE FUNCTION worker_last_run()
RETURNS TABLE (last_run_at timestamptz, instance text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT h.last_run_at, h.instance FROM worker_heartbeats h JOIN tenants t ON t.id = h.tenant_id AND t.status = 'active'
   ORDER BY h.last_run_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION worker_last_run() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION worker_last_run() TO mice_app;

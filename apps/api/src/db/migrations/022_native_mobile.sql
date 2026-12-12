-- 022: M-1 mağaza uygulaması (Capacitor, apps/mobile) — additive only.
--  1. device_keys: device-bound ECDSA P-256 public keys of the store app (private key in iOS Keychain / Android Keystore behind an
--     OS-enforced biometric access control). A signature over the server's one-time challenge is the native equivalent of the
--     WebAuthn assertion (§15 Face ID step-up for money / contract / quote approvals). Never deleted: revoked_at.
--  2. auth_challenges: purposes for the device key + the decision a step-up challenge is bound to.
--  3. push_subscriptions: native APNs / FCM tokens next to Web Push subscriptions (platform + native_token).

CREATE TABLE device_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  key_id text NOT NULL UNIQUE CHECK (key_id ~ '^[A-Za-z0-9_-]{16,64}$'),
  -- SubjectPublicKeyInfo (DER) of an ECDSA P-256 key
  public_key bytea NOT NULL,
  algorithm text NOT NULL DEFAULT 'ES256' CHECK (algorithm = 'ES256'),
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  protection text NOT NULL CHECK (protection IN ('biometry_current_set', 'biometry_any')),
  device_label text,
  created_at timestamptz NOT NULL DEFAULT app_now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text
);
CREATE INDEX device_keys_user ON device_keys (tenant_id, user_id) WHERE revoked_at IS NULL;
SELECT apply_standard_policies('device_keys');

ALTER TABLE auth_challenges DROP CONSTRAINT IF EXISTS auth_challenges_purpose_check;
ALTER TABLE auth_challenges ADD CONSTRAINT auth_challenges_purpose_check
  CHECK (purpose IN ('register', 'authenticate', 'device_register', 'device_authenticate'));
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS decision_id uuid REFERENCES decisions(id);

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'ios', 'android'));
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS native_token text;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS app_id text;
ALTER TABLE push_subscriptions ALTER COLUMN p256dh DROP NOT NULL;
ALTER TABLE push_subscriptions ALTER COLUMN auth_secret DROP NOT NULL;
ALTER TABLE push_subscriptions ADD CONSTRAINT push_subscriptions_platform_fields CHECK (
  (platform = 'web' AND p256dh IS NOT NULL AND auth_secret IS NOT NULL)
  OR (platform IN ('ios', 'android') AND native_token IS NOT NULL)
);

SELECT apply_tenant_foreign_keys();

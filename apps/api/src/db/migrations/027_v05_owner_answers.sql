-- 027: ürün sahibi cevapları V5-Q1…Q4 (05.12.2026). Additive only.

-- ---------------------------------------------------------------- V5-Q1 sistem bildirimleri (ana çatı 6)
-- The ONLY outbound messages that may leave without a human approval (outbox.autonomous = true) are the system notices
-- in SYSTEM_NOTICE_KINDS (packages/shared/src/ai-authority.ts): the KVKK consent notice to a guest and the critical-push
-- fallback to the agency's own admin. The delivery path refuses anything else (assertOutboundAllowed); this trigger
-- repeats the rule in the database. Insert / update only — historical rows are left as they are (no rewrite, no delete).
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS system_notice text;

CREATE OR REPLACE FUNCTION outbox_system_notice_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.autonomous IS NOT DISTINCT FROM OLD.autonomous
     AND NEW.system_notice IS NOT DISTINCT FROM OLD.system_notice THEN
    RETURN NEW;
  END IF;
  IF NEW.system_notice IS NOT NULL AND NEW.system_notice NOT IN ('kvkk_consent_notice', 'admin_critical_fallback') THEN
    RAISE EXCEPTION 'unknown system notice: %', NEW.system_notice USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.autonomous AND NEW.system_notice IS NULL THEN
    RAISE EXCEPTION 'outbound message without human approval is refused (only system notices may be autonomous)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.system_notice IS NOT NULL AND NOT NEW.autonomous THEN
    RAISE EXCEPTION 'a system notice is always flagged autonomous' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS outbox_system_notice_guard ON outbox;
CREATE TRIGGER outbox_system_notice_guard BEFORE INSERT OR UPDATE ON outbox
  FOR EACH ROW EXECUTE FUNCTION outbox_system_notice_guard();

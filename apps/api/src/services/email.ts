// Outbound messaging. §3.3: every external message leaves from a HUMAN's own address after human approval.
// Ana çatı 6 / V5-Q1: the only messages that may leave WITHOUT a human approval are the system notices in
// SYSTEM_NOTICE_KINDS (KVKK consent notice to a guest, critical-push fallback to the agency's own admin). Every provider
// calls assertOutboundAllowed() before writing the outbox row; the DB trigger outbox_system_notice_guard (027) repeats it.
// No real SMTP in this phase: OutboxEmailProvider writes to the `outbox` table (and the console in dev).
// A production implementation (Google Workspace / Microsoft Graph "send as user") implements the same interface.
import { isSystemNoticeKind, SYSTEM_NOTICE_KINDS, type SystemNoticeKind } from '@mice/shared';
import type { Db } from '../db/pool.js';
import { forbidden } from '../errors.js';

export interface EmailMessage {
  tenantId: string;
  draftId?: string | null;
  channel?: 'email' | 'whatsapp' | 'sms';
  from: string;
  to: string;
  subject: string | null;
  body: string;
  /** values (e.g. one-time public link tokens) that must never be persisted — redacted in the outbox copy */
  secrets?: string[];
  /** sent without a human approval — only allowed together with a `systemNotice` from SYSTEM_NOTICE_KINDS */
  autonomous?: boolean;
  /** which allowed system notice this autonomous message is (V5-Q1) */
  systemNotice?: SystemNoticeKind | null;
  /** project the message belongs to (reply linking / threading in the SMTP provider; derived from draftId when absent) */
  projectId?: string | null;
  /** sms / whatsapp only: a pre-approved WhatsApp template the live messaging provider may use outside the 24 h window
   *  (field-extra approval / quote reminder are also derived from the draft; critical_alert is passed by the §15 fallback) */
  waTemplate?: { key: 'field_extra' | 'quote_reminder' | 'critical_alert'; params: string[]; buttonPayload?: string; urlSuffix?: string } | null;
}

export interface EmailProvider {
  readonly name: string;
  send(db: Db, msg: EmailMessage): Promise<{ id: string }>;
}

/**
 * V5-Q1 guard on the delivery path: a message without a human approval (`autonomous`) must name one of the allowed
 * SYSTEM_NOTICE_KINDS; anything else is refused before it reaches the outbox. Returns the normalized flags to persist.
 */
export function assertOutboundAllowed(msg: { autonomous?: boolean; systemNotice?: string | null }): { autonomous: boolean; systemNotice: SystemNoticeKind | null } {
  const notice = msg.systemNotice ?? null;
  if (notice !== null && !isSystemNoticeKind(notice)) {
    throw forbidden(`Bilinmeyen sistem bildirimi: ${notice}`, 'AUTONOMOUS_OUTBOUND_REFUSED');
  }
  if (msg.autonomous && notice === null) {
    throw forbidden(`İnsan onayı olmadan dışarıya mesaj gönderilemez (yalnız sistem bildirimleri: ${SYSTEM_NOTICE_KINDS.join(', ')})`, 'AUTONOMOUS_OUTBOUND_REFUSED');
  }
  return { autonomous: notice !== null, systemNotice: notice };
}

export function redact(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join('[gizli-bağlantı]');
  return out;
}

export class OutboxEmailProvider implements EmailProvider {
  readonly name = 'outbox';
  constructor(private opts: { log?: boolean; onSend?: (msg: EmailMessage) => void } = {}) {}
  async send(db: Db, msg: EmailMessage): Promise<{ id: string }> {
    const gate = assertOutboundAllowed(msg);
    const body = redact(msg.body, msg.secrets);
    const { rows } = await db.query(
      `INSERT INTO outbox (tenant_id, draft_id, channel, from_address, to_address, subject, body, provider, autonomous, system_notice)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [msg.tenantId, msg.draftId ?? null, msg.channel ?? 'email', msg.from, msg.to, msg.subject, body, this.name, gate.autonomous, gate.systemNotice],
    );
    if (this.opts.log) console.log(`[outbox] ${msg.from} → ${msg.to}: ${msg.subject ?? ''}\n${msg.body}\n`);
    this.opts.onSend?.(msg);
    return { id: rows[0].id };
  }
}

/** Test helper: records the full (unredacted) messages in memory in addition to the outbox row. */
export class CapturingEmailProvider extends OutboxEmailProvider {
  readonly sent: EmailMessage[];
  constructor() {
    const sent: EmailMessage[] = [];
    super({ onSend: (m) => sent.push(m) });
    this.sent = sent;
  }
}

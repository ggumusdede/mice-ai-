// V5-Q1 (ürün sahibi kararı 05.12.2026, ana çatı 6): the ONLY outbound messages that leave without a human approval are the
// system notices in SYSTEM_NOTICE_KINDS (KVKK consent notice to a guest, critical-push fallback to the agency's own admin).
// Any other autonomous outbound message is refused by the delivery path (assertOutboundAllowed) AND by the DB guard (027).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SYSTEM_NOTICE_KINDS } from '@mice/shared';
import { withSystemCtx } from '../src/context.js';
import { assertOutboundAllowed } from '../src/services/email.js';
import { closeApp, makeApp, newTenant, ownerSql, resetClock, type TestApp } from './helpers.js';

let T: TestApp;
let t: Awaited<ReturnType<typeof newTenant>>;
beforeAll(async () => {
  T = await makeApp();
  t = await newTenant('sysnotice');
});
beforeEach(() => resetClock());
afterAll(() => closeApp(T));

const msg = (extra: Record<string, unknown>) => ({
  tenantId: t.tenantId, from: 'system', to: 'guest@example.test', subject: 'x', body: 'y', channel: 'email' as const, ...extra,
});

describe('V5-Q1 system notices — the single allow-list for autonomous outbound', () => {
  it('the allow-list is exactly the KVKK consent notice and the admin critical-push fallback', () => {
    expect([...SYSTEM_NOTICE_KINDS].sort()).toEqual(['admin_critical_fallback', 'kvkk_consent_notice']);
  });

  it('service guard: autonomous without a listed system notice is refused; listed kinds pass; human-approved mail is untouched', () => {
    const code = (f: () => unknown) => { try { f(); return null; } catch (e) { return (e as { code?: string }).code; } };
    expect(code(() => assertOutboundAllowed({ autonomous: true }))).toBe('AUTONOMOUS_OUTBOUND_REFUSED');
    expect(code(() => assertOutboundAllowed({ autonomous: true, systemNotice: 'supplier_rfq_reminder' }))).toBe('AUTONOMOUS_OUTBOUND_REFUSED');
    for (const k of SYSTEM_NOTICE_KINDS) expect(assertOutboundAllowed({ autonomous: true, systemNotice: k })).toEqual({ autonomous: true, systemNotice: k });
    expect(assertOutboundAllowed({})).toEqual({ autonomous: false, systemNotice: null });
  });

  it('delivery path: any other autonomous kind is refused before it reaches the outbox (all providers share the guard)', async () => {
    const before = T.email.sent.length;
    for (const extra of [{ autonomous: true }, { autonomous: true, systemNotice: 'supplier_rfq_reminder' }, { autonomous: true, channel: 'whatsapp', to: '+905321234567' }]) {
      await expect(withSystemCtx(T.app.deps, t.tenantId, { type: 'system', id: null }, (ctx) => ctx.deps.email.send(ctx.db, msg(extra) as never)))
        .rejects.toMatchObject({ code: 'AUTONOMOUS_OUTBOUND_REFUSED' });
    }
    expect(T.email.sent.length).toBe(before);
    const ok = await withSystemCtx(T.app.deps, t.tenantId, { type: 'system', id: null },
      (ctx) => ctx.deps.email.send(ctx.db, msg({ autonomous: true, systemNotice: 'kvkk_consent_notice' }) as never));
    const [row] = await ownerSql('SELECT autonomous, system_notice FROM outbox WHERE id = $1', [ok.id]);
    expect(row).toEqual({ autonomous: true, system_notice: 'kvkk_consent_notice' });
  });

  it('DB guard (027): an autonomous outbox row without a listed system notice cannot be written, not even by the owner role', async () => {
    const ins = (autonomous: boolean, notice: string | null) => ownerSql(
      `INSERT INTO outbox (tenant_id, channel, from_address, to_address, subject, body, provider, autonomous, system_notice)
       VALUES ($1, 'email', 'system', 'x@example.test', 's', 'b', 'outbox', $2, $3) RETURNING id`, [t.tenantId, autonomous, notice]);
    await expect(ins(true, null)).rejects.toThrow(/human approval/);
    await expect(ins(true, 'supplier_rfq_reminder')).rejects.toThrow(/unknown system notice/);
    await expect(ins(false, 'kvkk_consent_notice')).rejects.toThrow(/autonomous/);
    for (const k of SYSTEM_NOTICE_KINDS) expect((await ins(true, k))[0].id).toBeTruthy();
    const [human] = await ins(false, null);
    // a human-approved row cannot be flipped to autonomous afterwards
    await expect(ownerSql('UPDATE outbox SET autonomous = true WHERE id = $1', [human.id])).rejects.toThrow(/human approval/);
  });
});

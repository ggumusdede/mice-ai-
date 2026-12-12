// Senaryolar — PRD v0.5 "kurallar B": prim paneli (§20.9), etkinlik sonrası (§20.10), kapsam / program / tatiller (§20.11),
// SSO + mali müşavir (§20.13). docs/10-senaryolar.md V5B-01…V5B-16.
import { afterEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createHash, randomBytes } from 'node:crypto';
import { CUSTOMER_SPEND_SUMMARY_KEYS } from '@mice/shared';
import { leakedKeys } from '@mice/domain';
import { BIO, client, ist, makeWorld, ownerSql, P, REQUEST_TEXT, scenarioSuite, type World } from './_scenario.js';
import { login } from '../helpers.js';
import { setIntegrationFetch } from '../../src/services/integrations-http.js';
import { toCustomerSpendSummary } from '../../src/services/post-event.js';
import { withUserCtx } from '../../src/context.js';

const IDP = 'https://idp.test';
const S = scenarioSuite({
  env: {
    SSO_GOOGLE_CLIENT_ID: 'gid', SSO_GOOGLE_CLIENT_SECRET: 'gsecret', SSO_GOOGLE_AUTH_URL: `${IDP}/authorize`, SSO_GOOGLE_TOKEN_URL: `${IDP}/token`,
    SSO_MICROSOFT_CLIENT_ID: 'mid', SSO_MICROSOFT_CLIENT_SECRET: 'msecret', SSO_MICROSOFT_AUTH_URL: `${IDP}/ms/authorize`, SSO_MICROSOFT_TOKEN_URL: `${IDP}/ms/token`,
  },
});
afterEach(() => setIntegrationFetch(null));

const APP_URL = process.env.TEST_DATABASE_URL ?? 'postgres://mice_app:mice_app@localhost:5432/mice_test';

/** SQL as mice_app with a full user context (RLS + restrictive bonus policies apply). */
async function asDbUser(tenantId: string, userId: string, sql: string, params: unknown[] = []) {
  const c = new pg.Client({ connectionString: APP_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.actor_type', 'user', true)`, [tenantId, userId]);
    const r = await c.query(sql, params);
    await c.query('COMMIT');
    return r.rows;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

/** A read-only accountant user of the world's tenant (same demo password). */
async function accountant(w: World) {
  const email = `mm-${randomBytes(3).toString('hex')}@${w.slug}.test`;
  const row = (await ownerSql(`INSERT INTO users (tenant_id, email, password_hash, full_name, role) SELECT tenant_id, $2, password_hash, 'Mali Müşavir', 'accountant'
    FROM users WHERE id = $1 RETURNING id`, [w.user('admin').id, email]))[0];
  return { id: row.id as string, email, api: client(w.T.app, await login(w.T.app, email)) };
}

/** Signed project + supplier + customer invoices (EUR) + customer collection matched from a bank line. */
async function collected(w: World, p: P, { collect = true } = {}) {
  const rec = (await p.finance('receivable'))[0];
  const sup = (await p.finance('payable')).reduce((s: number, e: any) => s + e.amount, 0);
  await w.finance.post('/api/finance/supplier-invoices', { projectId: p.id, supplierId: w.supplier('moda'), invoiceNo: `S-${p.code}`, amount: Math.round(sup * 100) / 100, currency: 'EUR', issueDate: '2026-11-20' });
  const ci = await w.finance.post('/api/finance/customer-invoices', { projectId: p.id, invoiceNo: `C-${p.code}`, amount: rec.amount, currency: 'EUR', issueDate: '2026-11-20' });
  expect(ci.status).toBe(200);
  if (collect) {
    await w.finance.post('/api/finance/bank-statements', { csv: `Tarih;Açıklama;Tutar;Döviz\n21.11.2026;Havale ${p.code};${rec.amount.toFixed(2).replace('.', ',')};EUR` });
    const tx = (await w.finance.get('/api/finance/bank-transactions')).body.items.find((t: any) => t.description.includes(p.code));
    expect((await w.finance.post(`/api/finance/bank-transactions/${tx.id}/match`, { entryId: ci.body.id })).body.status).toBe('matched');
  }
  return { revenue: rec.amount, cost: sup };
}

/** Won + signed project. The quote approval card is decided whenever one is open (PRD v0.5 §20.5: always manager + Face ID). */
function signed(w: World): PromiseLike<P> {
  return w.flow().intake(REQUEST_TEXT, { customer: 'trusted' })
    .offers({ accommodation: { moda: 105, kalamis: 150 }, hall: { moda: 1300 } })
    .as('admin').quote()
    .step('approve-quote-if-needed', async (ww, p) => {
      const card = (await ww.cards({ kind: 'quote_approval', projectId: p.id }))[0];
      if (card) {
        const r = await ww.decide(card, 'approve', { reason: 'test', bio: true });
        if (r.status !== 200) throw new Error(`quote approval ${r.status} ${JSON.stringify(r.body)}`);
      }
    })
    .send().accept().contract('moda').approveContract().sign();
}

const audits = (tenantId: string, entity: string, actorId?: string) =>
  ownerSql(`SELECT * FROM audit_log WHERE tenant_id = $1 AND entity = $2 ${actorId ? 'AND actor_id = $3' : ''} ORDER BY id`, actorId ? [tenantId, entity, actorId] : [tenantId, entity]);

describe('§20.9 prim paneli', () => {
  it('V5B-01 prim hesabı yalnız yönetici + mali müşavir; primi alacak kişi dahil herkes 403, DB politikası da satır göstermez', async () => {
    const w = await makeWorld(S, 'v5b1');
    const p = await signed(w);
    expect((await w.admin.post('/api/bonus/rules', { name: 'Standart', rate: 0.1 })).status).toBe(200);
    expect((await w.admin.post(`/api/bonus/projects/${p.id}/shares`, { shares: [{ userId: w.user('clerk').id, sharePct: 60 }, { userId: w.user('ops').id, sharePct: 40 }] })).status).toBe(200);
    expect((await w.admin.get('/api/bonus/panel')).status).toBe(200);
    for (const who of ['clerk', 'ops', 'field', 'finance'] as const) {
      for (const url of ['/api/bonus/panel', '/api/bonus/rules', `/api/bonus/panel?projectId=${p.id}`]) {
        const r = await w.as[who].get(url);
        expect(r.status, `${who} ${url}`).toBe(403);
        expect(r.body.error.code).toBe('BONUS_HIDDEN');
      }
      expect((await w.as[who].post('/api/bonus/rules', { name: 'x', rate: 0.5 })).status).toBe(403);
    }
    // the beneficiary (clerk, 60 %) in the database itself: restrictive RLS policy → 0 rows; the admin sees them
    expect(await asDbUser(w.t.tenantId, w.user('clerk').id, 'SELECT * FROM project_bonus_shares')).toHaveLength(0);
    expect(await asDbUser(w.t.tenantId, w.user('clerk').id, 'SELECT * FROM bonus_rules')).toHaveLength(0);
    expect(await asDbUser(w.t.tenantId, w.user('admin').id, 'SELECT * FROM project_bonus_shares')).toHaveLength(2);
    await expect(asDbUser(w.t.tenantId, w.user('clerk').id, `INSERT INTO bonus_rules (tenant_id, name, rate) VALUES ($1, 'x', 0.9)`, [w.t.tenantId])).rejects.toThrow();
    // the salesperson still sees the profit of the project they prepared (not a bonus)
    expect((await p.detail('clerk')).profit.expected).not.toBeNull();
    // showEstimatedBonus (S-11) stays hidden for this agency even if switched on
    await w.rules({ showEstimatedBonus: true });
    expect((await w.clerk.get('/api/me/performance')).body.estimatedBonus).toBeNull();
  });

  it('V5B-02 taban tahsil edilmiş gerçekleşen kâr; yönetici Face ID ile onaylar → kesin, değiştirilemez, denetimde', async () => {
    const w = await makeWorld(S, 'v5b2');
    const p = await signed(w);
    await w.admin.post('/api/bonus/rules', { name: 'Standart', rate: 0.1 });
    const shares = await w.admin.post(`/api/bonus/projects/${p.id}/shares`, { shares: [{ userId: w.user('clerk').id, sharePct: 60 }, { userId: w.user('ops').id, sharePct: 40 }], reason: 'proje açılışı' });
    expect(shares.body.items.map((s: any) => s.sharePct).sort()).toEqual([40, 60]);
    expect((await w.admin.post(`/api/bonus/projects/${p.id}/shares`, { shares: [{ userId: w.user('clerk').id, sharePct: 70 }, { userId: w.user('ops').id, sharePct: 40 }] })).body.error.code).toBe('INVALID_SHARES');
    // invoiced but not collected → base 0, not approvable
    const money = await collected(w, p, { collect: false });
    let row = (await w.admin.get(`/api/bonus/panel?projectId=${p.id}`)).body.projects[0];
    expect(row.collectedRatio).toBe(0);
    expect(row.base).toBe(0);
    expect(row.blockers).toContain('Tahsilat yok');
    const early = await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('clerk').id, decision: 'approved', biometric: BIO });
    expect(early.body.error.code).toBe('BONUS_NOT_EARNED');
    // collection arrives → base = realized profit × 1
    const ci = (await p.finance('customer_invoice'))[0];
    await w.finance.post('/api/finance/bank-statements', { csv: `Tarih;Açıklama;Tutar;Döviz\n22.11.2026;Tahsilat ${p.code};${money.revenue.toFixed(2).replace('.', ',')};EUR` });
    const tx = (await w.finance.get('/api/finance/bank-transactions')).body.items.find((t: any) => t.description.includes(p.code));
    await w.finance.post(`/api/finance/bank-transactions/${tx.id}/match`, { entryId: ci.id });
    row = (await w.admin.get(`/api/bonus/panel?projectId=${p.id}`)).body.projects[0];
    const profit = Math.round((money.revenue - money.cost) * 100) / 100;
    expect(row.collectedRatio).toBe(1);
    expect(row.base).toBeCloseTo(profit, 1);
    const clerkLine = row.lines.find((l: any) => l.userId === w.user('clerk').id);
    expect(clerkLine.amount).toBeCloseTo(profit * 0.1 * 0.6, 1);
    // approval needs Face ID
    expect((await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('clerk').id, decision: 'approved' })).status).toBe(403);
    const ok = await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('clerk').id, decision: 'approved', biometric: BIO });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ decision: 'approved', sharePct: 60, rate: 0.1 });
    expect(ok.body.amount).toBeCloseTo(clerkLine.amount, 2);
    // final: a second decision, a share change afterwards and a raw UPDATE are all refused / harmless
    expect((await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('clerk').id, decision: 'declined', note: 'x' })).body.error.code).toBe('BONUS_FINAL');
    await expect(ownerSql('UPDATE bonus_awards SET amount = 1 WHERE id = $1', [ok.body.id])).rejects.toThrow();
    await expect(ownerSql('DELETE FROM bonus_awards WHERE id = $1', [ok.body.id])).rejects.toThrow();
    await w.admin.post(`/api/bonus/projects/${p.id}/shares`, { shares: [{ userId: w.user('clerk').id, sharePct: 10 }, { userId: w.user('ops').id, sharePct: 40 }] });
    row = (await w.admin.get(`/api/bonus/panel?projectId=${p.id}`)).body.projects[0];
    expect(row.lines.find((l: any) => l.userId === w.user('clerk').id).award.amount).toBeCloseTo(ok.body.amount, 2);
    // decline needs a reason; audit rows for rule, shares and awards
    expect((await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('ops').id, decision: 'declined' })).body.error.code).toBe('REASON_REQUIRED');
    expect((await w.admin.post('/api/bonus/decide', { projectId: p.id, userId: w.user('ops').id, decision: 'declined', note: 'Hedef tutmadı' })).body.decision).toBe('declined');
    for (const e of ['bonus_rules', 'project_bonus_shares', 'bonus_awards']) expect((await audits(w.t.tenantId, e)).length, e).toBeGreaterThan(0);
    expect((await audits(w.t.tenantId, 'bonus_awards')).every((a) => a.actor_id === w.user('admin').id)).toBe(true);
  });
});

describe('§20.13 mali müşavir (salt okuma)', () => {
  it('V5B-03 finans + prim okur; her yazma 403 + denetim satırı; kapsam dışı sayfa 403; kendi şifresini değiştirebilir', async () => {
    const w = await makeWorld(S, 'v5b3');
    const p = await signed(w);
    await w.admin.post('/api/bonus/rules', { name: 'Standart', rate: 0.1 });
    const mm = await accountant(w);
    const panel = await mm.api.get('/api/bonus/panel');
    expect(panel.status).toBe(200);
    expect(panel.body.canEdit).toBe(false);
    for (const url of ['/api/finance/entries', '/api/finance/bank-transactions', '/api/projects', `/api/projects/${p.id}/realized-fx`, '/api/auth/me', '/api/fx/rates']) {
      expect((await mm.api.get(url)).status, url).toBe(200);
    }
    for (const url of ['/api/decisions', `/api/projects/${p.id}`, `/api/projects/${p.id}/guests`, '/api/audit', '/api/users']) {
      const r = await mm.api.get(url);
      expect(r.status, url).toBe(403);
      expect(r.body.error.code).toBe('ACCOUNTANT_SCOPE');
    }
    const writes: [string, string, unknown][] = [
      ['POST', '/api/bonus/rules', { name: 'x', rate: 0.2 }],
      ['POST', `/api/bonus/projects/${p.id}/shares`, { shares: [] }],
      ['PATCH', '/api/rules', { rfqMinSuppliers: 2 }],
      ['POST', '/api/finance/customer-invoices', { projectId: p.id, invoiceNo: 'X', amount: 1, currency: 'EUR', issueDate: '2026-11-20' }],
      ['POST', `/api/projects/${p.id}/close`, {}],
    ];
    const before = (await audits(w.t.tenantId, 'access', mm.id)).length;
    for (const [m, url, body] of writes) {
      const r = m === 'POST' ? await mm.api.post(url, body) : await mm.api.patch(url, body);
      expect(r.status, url).toBe(403);
      expect(r.body.error.code).toBe('ACCOUNTANT_READ_ONLY');
    }
    const rows = await audits(w.t.tenantId, 'access', mm.id);
    expect(rows.length - before).toBe(writes.length);
    expect(rows.slice(-writes.length).every((a) => a.action === 'denied')).toBe(true);
    expect(rows.filter((a) => a.action === 'read').length).toBeGreaterThanOrEqual(7);
    expect(rows[0].after).toMatchObject({ role: 'accountant' });
    // own password change is the one allowed write
    expect((await mm.api.post('/api/auth/password', { currentPassword: 'demo1234', newPassword: 'yeni-sifre-12345' })).status).toBe(200);
  });

  it('V5B-04 veritabanı katmanı: mali müşavirin işlemi READ ONLY — servis kodu yazmaya çalışsa da Postgres reddeder', async () => {
    const w = await makeWorld(S, 'v5b4');
    const mm = await accountant(w);
    await expect(withUserCtx(w.T.app.deps, { userId: mm.id, tenantId: w.t.tenantId }, null, (ctx) =>
      ctx.db.query(`UPDATE tenants SET name = name WHERE id = app_tenant_id()`), { skipTokenVersion: true })).rejects.toMatchObject({ code: '25006' });
    const rows = await withUserCtx(w.T.app.deps, { userId: mm.id, tenantId: w.t.tenantId }, null, (ctx) => ctx.db.query('SELECT count(*)::int AS n FROM finance_entries'), { skipTokenVersion: true });
    expect(rows.rows[0].n).toBeGreaterThanOrEqual(0);
  });
});

describe('§20.10 etkinlik sonrası', () => {
  it('V5B-05 teşekkür + 3 soruluk anket etkinlik bitişi +1 gün: hızlı onay kartı, otomatik gönderim yok, kapanış ikinci anket açmaz', async () => {
    const w = await makeWorld(S, 'v5b5');
    const p = await signed(w);
    const sent = w.mails.length;
    expect(await w.worker('2027-03-14T20:00')).not.toContain(`post_event_thanks:${p.id}`); // event ends 14.03
    const done = await w.worker('2027-03-15T10:00');
    expect(done).toContain(`post_event_thanks:${p.id}`);
    const card = (await w.cards({ kind: 'outbound_message', projectId: p.id })).find((c) => c.detail.template === 'post_event_thanks');
    expect(card.primaryActionLabel).toBe('Teşekkürü gönder');
    expect(card.draft.body).toMatch(/\/survey\/[A-Za-z0-9_-]{20,}/);
    expect(w.mails.length).toBe(sent); // nothing left the building
    expect(await w.worker('2027-03-16T10:00')).not.toContain(`post_event_thanks:${p.id}`);
    expect((await w.cards({ kind: 'outbound_message', projectId: p.id })).filter((c) => c.detail.template === 'post_event_thanks')).toHaveLength(1);
    const st = (await w.clerk.get(`/api/projects/${p.id}/post-event`)).body;
    expect(st).toMatchObject({ endDate: '2027-03-14', thanksDueOn: '2027-03-15' });
    expect(st.thanksCardCreatedAt).not.toBeNull();
    expect((await ownerSql('SELECT count(*)::int AS n FROM surveys WHERE project_id = $1', [p.id]))[0].n).toBe(1);
  });

  it('V5B-06 harcama özeti: bütçe + gerçekleşen SATIŞ; alış / kâr / marj alanı sızarsa test kırılır; saha rolü göremez', async () => {
    const w = await makeWorld(S, 'v5b6');
    const p = await signed(w);
    await collected(w, p);
    const r = await w.clerk.get(`/api/projects/${p.id}/spend-summary`);
    expect(r.status).toBe(200);
    expect(leakedKeys(r.body, CUSTOMER_SPEND_SUMMARY_KEYS)).toEqual([]);
    expect(JSON.stringify(r.body)).not.toMatch(/cost|profit|margin|markup|purchase|commission|supplier/i);
    expect(r.body.realizedSale).toBeGreaterThan(0);
    expect(r.body.plannedSale).toBeGreaterThan(0);
    expect(r.body.budget).not.toBeUndefined();
    // the serializer is a whitelist: injected cost fields never pass
    const x = toCustomerSpendSummary({ ...r.body, costEur: 1, lines: [{ label: 'a', plannedSale: 1, realizedSale: 1, unitCostEur: 5, margin: 0.2 }] } as never);
    expect(leakedKeys(x, CUSTOMER_SPEND_SUMMARY_KEYS)).toEqual([]);
    expect(JSON.stringify(x)).not.toMatch(/cost|margin/i);
    expect((await w.field.get(`/api/projects/${p.id}/spend-summary`)).status).toBe(403);
    // "send to customer" = one-tap card with the same sale-only text
    const d = await w.clerk.post(`/api/projects/${p.id}/spend-summary/draft`, {});
    expect(d.status).toBe(200);
    const card = (await w.cards({ kind: 'outbound_message', projectId: p.id })).find((c) => c.detail.template === 'spend_summary');
    expect(card.draft.body).toContain('Gerçekleşen');
    expect(card.draft.body).not.toMatch(/alış|kâr|marj/i);
  });

  it('V5B-07 tekrar eden etkinlik: sonraki dönemden 4 ay önce görev + müşteri taslağı (hızlı onay), dönem başına bir kez', async () => {
    const w = await makeWorld(S, 'v5b7');
    const p = await signed(w);
    const st = (await w.clerk.patch(`/api/projects/${p.id}/recurring`, { recurring: true, recurrenceMonths: 12 })).body;
    expect(st).toMatchObject({ recurring: true, recurrenceMonths: 12, nextPeriodStart: '2028-03-12', reminderDueOn: '2027-11-12' });
    expect(await w.worker('2027-11-11T10:00')).not.toContain(`recurring_reminder:${p.id}`);
    expect(await w.worker('2027-11-12T10:00')).toContain(`recurring_reminder:${p.id}`);
    expect((await p.tasks('recurring_event'))).toHaveLength(1);
    const card = (await w.cards({ kind: 'outbound_message', projectId: p.id })).find((c) => c.detail.template === 'recurring_event');
    expect(card.summary).toContain('2028-03-12');
    expect(await w.worker('2027-11-20T10:00')).not.toContain(`recurring_reminder:${p.id}`);
    await w.rules({ recurringEventReminderMonths: 3 });
    expect((await w.clerk.get(`/api/projects/${p.id}/post-event`)).body.reminderDueOn).toBe('2027-12-12');
  });

  it('V5B-08 etkinlik özet raporu: saha fotoğrafı + check-in + program → AI taslak, yönetici onaylar, onaylı rapor kilitli', async () => {
    const w = await makeWorld(S, 'v5b8');
    const p = await signed(w);
    await w.ops.post(`/api/projects/${p.id}/guests`, { guests: [{ fullName: 'Ayşe Demir', email: 'ayse@example.com', roomType: 'SGL' }, { fullName: 'Mehmet Kara', roomType: 'DBL' }] });
    const guests = (await w.ops.get(`/api/projects/${p.id}/guests`)).body.items;
    expect((await w.field.post(`/api/guests/${guests[0].id}/check-in`, { checkedIn: true })).status).toBe(200);
    expect((await w.clerk.post(`/api/guests/${guests[0].id}/check-in`, { checkedIn: true })).status).toBe(403);
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const boundary = '----v5b8';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\nAçılış\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
      png, Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await w.T.app.inject({ method: 'POST', url: `/api/projects/${p.id}/photos`, payload: body, headers: { authorization: `Bearer ${w.tokens.field}`, 'content-type': `multipart/form-data; boundary=${boundary}` } });
    expect(up.statusCode).toBe(200);
    await w.ops.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '09:30', end: '10:30', title: 'Açılış konuşması', room: 'Salon A' });
    const rep = await w.ops.post(`/api/projects/${p.id}/event-report`, {});
    expect(rep.status).toBe(200);
    expect(rep.body).toMatchObject({ status: 'draft', version: 1, content: { checkIns: { checkedIn: 1 }, issues: 0 } });
    expect(rep.body.content.photos).toHaveLength(1);
    expect(rep.body.content.programme[0]).toMatchObject({ title: 'Açılış konuşması', start: '09:30' });
    expect(rep.body.summary).toBeTruthy();
    // guest names never reach the model (only counts + session titles)
    const ai = await ownerSql(`SELECT input_summary, output FROM ai_actions WHERE project_id = $1 AND input_summary->>'kind' = 'event_summary_report'`, [p.id]);
    expect(JSON.stringify(ai)).not.toContain('Ayşe');
    expect((await w.ops.post(`/api/event-reports/${rep.body.id}/approve`, {})).status).toBe(403);
    const ok = await w.admin.post(`/api/event-reports/${rep.body.id}/approve`, { summary: 'Onaylı özet' });
    expect(ok.body).toMatchObject({ status: 'approved', summary: 'Onaylı özet' });
    await expect(ownerSql(`UPDATE event_reports SET summary = 'x' WHERE id = $1`, [rep.body.id])).rejects.toThrow();
    expect((await w.admin.post(`/api/event-reports/${rep.body.id}/approve`, {})).body.error.code).toBe('REPORT_NOT_DRAFT');
    const st = (await w.admin.get(`/api/projects/${p.id}/post-event`)).body;
    expect(st.photos).toBe(1);
    expect(st.report.status).toBe('approved');
  });
});

describe('§20.11 kapsam: program, yurt dışı, IATA, resmi tatiller', () => {
  it('V5B-09 saat saat program + konuşmacı (kaleme bağlı) → program belgesi veriden; değişiklik belgeyi eskitir; uyarılar', async () => {
    const w = await makeWorld(S, 'v5b9');
    const p = await signed(w);
    let v = (await w.ops.post(`/api/projects/${p.id}/program/people`, { fullName: 'Prof. Dr. Ali Veli', role: 'speaker', organisation: 'Üniversite' })).body;
    const ali = v.people[0];
    expect(v.warnings.map((x: any) => x.code)).toContain('SPEAKER_LOGISTICS_MISSING');
    v = (await w.ops.patch(`/api/program/people/${ali.id}`, { accommodationItemId: p.item('accommodation') })).body;
    expect(v.warnings.map((x: any) => x.code)).not.toContain('SPEAKER_LOGISTICS_MISSING');
    expect((await w.ops.patch(`/api/program/people/${ali.id}`, { travelItemId: '00000000-0000-0000-0000-000000000000' })).body.error.code).toBe('INVALID_SERVICE_ITEM');
    await w.ops.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '09:00', end: '10:00', title: 'Açılış', room: 'Salon A', personIds: [ali.id] });
    v = (await w.ops.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '09:30', end: '11:00', title: 'Panel', room: 'salon a', personIds: [ali.id] })).body;
    expect(v.warnings.map((x: any) => x.code)).toEqual(expect.arrayContaining(['ROOM_OVERLAP', 'PERSON_OVERLAP']));
    expect((await w.ops.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '11:00', end: '10:00', title: 'x' })).body.error.code).toBe('INVALID_SESSION_TIME');
    expect((await w.field.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '12:00', end: '13:00', title: 'x' })).status).toBe(403);
    const doc = await w.ops.post(`/api/projects/${p.id}/documents`, { kind: 'program' });
    expect(doc.status).toBe(200);
    const stored = (await ownerSql(`SELECT content, status FROM documents WHERE project_id = $1 AND kind = 'program' AND superseded_by IS NULL ORDER BY version DESC LIMIT 1`, [p.id]))[0];
    expect(stored.status).toBe('current');
    expect(stored.content.agenda[0].sessions.map((s: any) => s.title)).toEqual(['Açılış', 'Panel']);
    expect(stored.content.agenda[0].sessions[0].speakers).toBe('Prof. Dr. Ali Veli');
    // a programme change → program document stale (single source of truth)
    await w.ops.patch(`/api/program/sessions/${v.sessions[1].id}`, { status: 'cancelled' });
    expect((await ownerSql(`SELECT status FROM documents WHERE project_id = $1 AND kind = 'program' AND superseded_by IS NULL ORDER BY version DESC LIMIT 1`, [p.id]))[0].status).toBe('stale');
    expect((await w.ops.get(`/api/projects/${p.id}/program`)).body.warnings.map((x: any) => x.code)).not.toContain('ROOM_OVERLAP');
  });

  it('V5B-10 yurt dışı: yabancı tedarikçi (ülke + yabancı vergi no, VKN aranmaz), etkinlik ülkesi, vergi notu [Doğrulanmalı]; IATA sorusu', async () => {
    const w = await makeWorld(S, 'v5b10');
    const p = await signed(w);
    const o = await w.ops.patch(`/api/suppliers/${w.supplier('moda')}/origin`, { country: 'de', foreignTaxId: 'DE123456789' });
    expect(o.body).toMatchObject({ country: 'DE', foreignTaxId: 'DE123456789', taxIdRequirement: 'foreign_tax_id', foreign: true });
    expect((await w.field.patch(`/api/suppliers/${w.supplier('moda')}/origin`, { country: 'TR' })).status).toBe(403);
    await w.clerk.patch(`/api/projects/${p.id}/scope`, { eventCountry: 'DE' });
    const s = (await w.clerk.get(`/api/projects/${p.id}/scope`)).body;
    expect(s.outbound).toBe(true);
    expect(s.taxNotes.find((x: any) => x.supplierId === w.supplier('moda')).rule).toMatchObject({ key: 'abroad_foreign_supplier', verified: false });
    expect(s.ticketFlow.mode).toBe('ask');
    await w.rules({ iataStatus: 'non_iata' });
    expect((await w.clerk.get(`/api/projects/${p.id}/scope`)).body.ticketFlow).toMatchObject({ mode: 'partner_supplier' });
    // back to TR: no foreign tax id kept
    expect((await w.ops.patch(`/api/suppliers/${w.supplier('moda')}/origin`, { country: 'TR', foreignTaxId: 'X1' })).body).toMatchObject({ foreignTaxId: null, taxIdRequirement: 'tr_vkn' });
  });

  it('V5B-11 resmi tatiller + arife yarım günü her yıl otomatik; yönetici ek gün ekler; iş günü hesapları uyar', async () => {
    const w = await makeWorld(S, 'v5b11');
    const h = (await w.clerk.get('/api/calendar/holidays?year=2026')).body;
    const byDate = Object.fromEntries(h.items.map((x: any) => [x.date, x]));
    expect(byDate['2026-03-19']).toMatchObject({ halfDay: true, source: 'table' });
    expect(byDate['2026-03-20']).toMatchObject({ halfDay: false, name: 'Ramazan Bayramı 1. gün' });
    expect(byDate['2026-10-28']).toMatchObject({ halfDay: true, source: 'fixed' });
    expect(byDate['2026-05-27']).toMatchObject({ name: 'Kurban Bayramı 1. gün' });
    const rules = (await w.admin.get('/api/rules')).body;
    expect(rules.businessHours.autoHolidays).toContain('2026-10-29');
    expect(rules.businessHours.halfDays).toContain('2026-10-28');
    // admin extra day: stored alone (computed days are never written back)
    await w.rules({ businessHours: { ...rules.businessHours, holidays: ['2026-12-31'] } });
    const stored = (await ownerSql(`SELECT value FROM rules WHERE tenant_id = $1 AND key = 'businessHours'`, [w.t.tenantId]))[0].value;
    expect(stored.holidays).toEqual(['2026-12-31']);
    expect(stored.autoHolidays).toBeUndefined();
    expect((await w.clerk.get('/api/calendar/holidays?year=2026')).body.items.find((x: any) => x.date === '2026-12-31')).toMatchObject({ source: 'agency' });
    // a year beyond the Diyanet table is computed (Umm al-Qura) and flagged for the admin to check
    expect((await w.clerk.get('/api/calendar/holidays?year=2029')).body.items.some((x: any) => x.source === 'computed')).toBe(true);
    // switched off → only the agency's days (the domain suite covers the business-time arithmetic: arife 13:00, 7 iş günü …)
    await w.rules({ autoTurkishHolidays: false });
    expect((await w.admin.get('/api/rules')).body.businessHours.autoHolidays).toBeUndefined();
  });
});

describe('§20.13 SSO (Google / Microsoft)', () => {
  const idToken = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const pkce = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }; };
  /** start → mock IdP (returns code, echoes nonce into the ID token) → callback → redirect URL */
  async function ssoLogin(w: World, provider: 'google' | 'microsoft', claims: (nonce: string) => Record<string, unknown>, client: 'web' | 'mobile' = 'web') {
    const { verifier, challenge } = pkce();
    const start = await w.T.app.inject({ method: 'GET', url: `/api/auth/sso/${provider}/start?client=${client}&challenge=${challenge}` });
    expect(start.statusCode).toBe(302);
    const auth = new URL(start.headers.location as string);
    expect(auth.origin).toBe(IDP);
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    const nonce = auth.searchParams.get('nonce')!;
    let tokenBody = '';
    setIntegrationFetch(async (url, init) => {
      tokenBody = String(init.body);
      expect(url).toBe(provider === 'google' ? `${IDP}/token` : `${IDP}/ms/token`);
      return new Response(JSON.stringify({ access_token: 'at', id_token: idToken(claims(nonce)), token_type: 'Bearer' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const cb = await w.T.app.inject({ method: 'GET', url: `/api/auth/sso/${provider}/callback?code=idp-code&state=${encodeURIComponent(auth.searchParams.get('state')!)}` });
    expect(cb.statusCode).toBe(302);
    if (tokenBody) expect(tokenBody).toContain('code_verifier=');
    return { location: new URL(cb.headers.location as string, 'http://app.test'), verifier };
  }
  const google = (email: string, extra: Record<string, unknown> = {}) => (nonce: string) => ({ iss: 'https://accounts.google.com', aud: 'gid', exp: Math.floor(Date.now() / 1000) + 3600, nonce, email, email_verified: true, ...extra });

  it('V5B-12 Google: doğrulanmış e-posta mevcut kullanıcıya bağlanır → tek kullanımlık kod + PKCE ile oturum; şifreli giriş de açık', async () => {
    const w = await makeWorld(S, 'v5b12');
    const { location, verifier } = await ssoLogin(w, 'google', google(w.user('clerk').email.toUpperCase()));
    expect(location.pathname).toBe('/giris/sso');
    const code = location.searchParams.get('code')!;
    expect(code).toBeTruthy();
    expect((await w.pub.post('/api/auth/sso/exchange', { code, verifier: pkce().verifier })).status).toBe(401); // wrong verifier
    const ex = await w.pub.post('/api/auth/sso/exchange', { code, verifier });
    expect(ex.status).toBe(200);
    expect(ex.body.user.id).toBe(w.user('clerk').id);
    expect((await client(w.T.app, ex.body.token).get('/api/auth/me')).status).toBe(200);
    expect((await w.pub.post('/api/auth/sso/exchange', { code, verifier })).status).toBe(401); // single use
    expect((await ownerSql('SELECT last_sso_provider FROM users WHERE id = $1', [w.user('clerk').id]))[0].last_sso_provider).toBe('google');
    // password login stays available (rule)
    expect((await w.pub.post('/api/auth/login', { email: w.user('clerk').email, password: 'demo1234' })).status).toBe(200);
    // mobile: system browser → deep link back to the app
    const m = await ssoLogin(w, 'google', google(w.user('ops').email), 'mobile');
    expect(m.location.protocol).toBe('worldmiceclub:');
    expect((await w.pub.post('/api/auth/sso/exchange', { code: m.location.searchParams.get('code'), verifier: m.verifier })).body.user.id).toBe(w.user('ops').id);
  });

  it('V5B-13 SSO reddi: doğrulanmamış e-posta, hesabı olmayan, kişisel hesap, kapalı sağlayıcı, yanlış nonce; şifre girişi kapatılabilir (yönetici hariç)', async () => {
    const w = await makeWorld(S, 'v5b13');
    const err = async (provider: 'google' | 'microsoft', claims: (n: string) => Record<string, unknown>) => (await ssoLogin(w, provider, claims)).location.searchParams.get('error');
    expect(await err('google', google(w.user('clerk').email, { email_verified: false }))).toBe('email_not_verified');
    expect(await err('google', google(`yok@${w.slug}.test`))).toBe('no_account');
    expect(await err('google', (n) => ({ ...google(w.user('clerk').email)(n), nonce: 'other' }))).toBe('invalid_nonce');
    expect(await err('google', (n) => ({ ...google(w.user('clerk').email)(n), aud: 'someone-else' }))).toBe('invalid_audience');
    const ms = (email: string, tid: string) => (nonce: string) => ({ iss: `https://login.microsoftonline.com/${tid}/v2.0`, aud: 'mid', exp: Math.floor(Date.now() / 1000) + 600, nonce, tid, email });
    expect(await err('microsoft', ms(w.user('clerk').email, '9188040d-6c67-4c5b-b112-36a304b66dad'))).toBe('personal_account_blocked');
    const okMs = await ssoLogin(w, 'microsoft', ms(w.user('finance').email, '11111111-2222-3333-4444-555555555555'));
    expect(okMs.location.searchParams.get('code')).toBeTruthy();
    await w.rules({ ssoProviders: ['microsoft'] });
    expect(await err('google', google(w.user('clerk').email))).toBe('provider_disabled');
    // the agency turns password login off → staff must use SSO, the admin keeps the password as fallback
    await w.rules({ passwordLoginEnabled: false });
    expect((await w.pub.post('/api/auth/login', { email: w.user('clerk').email, password: 'demo1234' })).body.error.code).toBe('PASSWORD_LOGIN_DISABLED');
    expect((await w.pub.post('/api/auth/login', { email: w.user('admin').email, password: 'demo1234' })).status).toBe(200);
    expect((await w.pub.get('/api/auth/sso/providers')).body.items).toEqual([{ provider: 'google', enabled: true }, { provider: 'microsoft', enabled: true }]);
    void ist;
  });

  it('V5B-14 ayrılan ekip üyesi: tek tıkla (acil devir) hesap kapanır → oturum düşer, SSO ile de giremez, bekleyen SSO kodu geçersiz, işler devredilir', async () => {
    const w = await makeWorld(S, 'v5b14');
    const p = await signed(w);
    await ownerSql('UPDATE projects SET owner_id = $2 WHERE id = $1', [p.id, w.user('clerk').id]);
    const pending = await ssoLogin(w, 'google', google(w.user('clerk').email));
    const h = await w.admin.post('/api/handovers', { fromUserId: w.user('clerk').id, toUserId: w.user('ops').id, mode: 'urgent', reason: 'İşten ayrıldı', biometric: BIO });
    expect(h.body.status).toBe('access_closed');
    expect((await w.clerk.get('/api/auth/me')).status).toBe(401);
    expect((await w.pub.post('/api/auth/sso/exchange', { code: pending.location.searchParams.get('code'), verifier: pending.verifier })).status).toBe(401);
    expect((await ssoLogin(w, 'google', google(w.user('clerk').email))).location.searchParams.get('error')).toBe('no_account');
    expect((await ownerSql('SELECT owner_id FROM projects WHERE id = $1', [p.id]))[0].owner_id).toBe(w.user('ops').id);
  });
});

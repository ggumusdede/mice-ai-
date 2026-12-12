// PRD v0.5 kalan kod işleri (v0.5-C) — yurt dışı Faz 1 kalanı (banka bilgisi, etkinlik yerel saati), haftalık kapora önce istisnaları,
// müşteri uyum kuralları → saha ekstrası. docs/10 V5C-01 … V5C-06.
import { describe, expect, it } from 'vitest';
import { client, makeWorld, ownerSql, REQUEST_TEXT, scenarioSuite, type World } from './_scenario.js';
import { login } from '../helpers.js';

const S = scenarioSuite();

async function prepayOf(w: World, projectId: string): Promise<any> {
  return (await w.finance.get(`/api/finance/entries?projectId=${projectId}`)).body.items.find((e: any) => e.kind === 'payable' && e.meta.part === 'prepayment');
}

describe('v0.5-C — yurt dışı Faz 1 kalanı, kapora önce istisnaları, uyum kuralı → saha', () => {
  it('V5C-01 yabancı tedarikçi banka bilgisi: IBAN ülkesinde IBAN (ülke uzunluğu + kontrol hanesi), diğerlerinde SWIFT/BIC + hesap + banka + alıcı; ödeme talebi buna göre', async () => {
    const w = await makeWorld(S, 'v5c01');
    const p = await w.flow().signed();
    const moda = w.supplier('moda');
    // a US supplier: no IBAN scheme → SWIFT details required at payment request
    const us = (await w.finance.put(`/api/suppliers/${moda}/banking`, { country: 'US', iban: null, foreignTaxId: '12-3456789' })).body;
    expect(us).toMatchObject({ country: 'US', scheme: 'swift', paymentReady: false });
    expect(us.missing).toEqual(['SWIFT/BIC', 'hesap numarası', 'banka adı', 'banka adresi', 'alıcı (hesap sahibi) adı']);
    const s = (await w.admin.get(`/api/suppliers/${moda}`)).body;
    expect(s.accreditationWarnings).not.toContain('Eksik: IBAN');
    expect(s.accreditationWarnings).toContain('Eksik: SWIFT/BIC');
    const prep = await prepayOf(w, p.id);
    const blocked = await w.finance.post('/api/finance/payment-requests', { entryId: prep.id });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('SUPPLIER_BANK_DETAILS_REQUIRED');
    // validation: BIC format, account number
    expect((await w.finance.put(`/api/suppliers/${moda}/banking`, { swiftBic: 'CHAS-US' })).body.error.code).toBe('INVALID_BIC');
    expect((await w.finance.put(`/api/suppliers/${moda}/banking`, { accountNumber: '12' })).body.error.code).toBe('INVALID_ACCOUNT_NUMBER');
    const ready = (await w.finance.put(`/api/suppliers/${moda}/banking`, {
      swiftBic: 'chasus33', accountNumber: '000123456789', bankName: 'JPMorgan Chase Bank', bankAddress: '383 Madison Ave, New York', beneficiaryName: 'Moda Hotels Inc.',
    })).body;
    expect(ready).toMatchObject({ swiftBic: 'CHASUS33', paymentReady: true, missing: [] });
    expect((await w.finance.post('/api/finance/payment-requests', { entryId: prep.id })).body.status).toBe('pending_approval');
    // IBAN countries: per-country length + checksum (DE = 22); a German supplier is paid to its IBAN
    expect((await w.clerk.put(`/api/suppliers/${w.supplier('kalamis')}/banking`, { country: 'DE', iban: 'DE89 3704 0044 0532 0130 0' })).body.error.code).toBe('INVALID_IBAN');
    const de = (await w.clerk.put(`/api/suppliers/${w.supplier('kalamis')}/banking`, { country: 'DE', iban: 'de89 3704 0044 0532 0130 00' })).body;
    expect(de).toMatchObject({ scheme: 'iban', iban: 'DE89370400440532013000', paymentReady: true });
    expect(de.warnings).toContain('SWIFT/BIC önerilir (yurt dışı havale)'); // recommended, not required
    // field role has no access to bank details
    expect((await w.field.get(`/api/suppliers/${moda}/banking`)).status).toBe(403);
  });

  it('V5C-02 etkinlik yerel saati: ülkeden varsayılan saat dilimi, elle seçim, geçersiz dilim reddi; program oturumları yerel + ofis saati; operasyon görevleri yerel 10:00', async () => {
    const w = await makeWorld(S, 'v5c02');
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' })
      .step('abroad', async (w2, pp) => {
        const r = await w2.clerk.patch(`/api/projects/${pp.id}/scope`, { eventCountry: 'AE' });
        expect(r.body).toMatchObject({ eventCountry: 'AE', eventTimezone: 'Asia/Dubai', eventTimezoneSource: 'country', timeDifference: '+1 sa' });
      })
      .offers({ accommodation: { moda: 105, kalamis: 150 }, hall: { moda: 1300 } })
      .as('admin').quote().send().accept().contract('moda').approveContract().sign();
    expect((await p.project()).eventTimezone).toBe('Asia/Dubai');
    expect((await w.clerk.get(`/api/projects/${p.id}/event-time`)).body).toMatchObject({ eventTimezone: 'Asia/Dubai', agencyTimezone: 'Europe/Istanbul', differsFromAgency: true, offsetLabel: '+1 sa' });
    // operations calendar: contract deadlines are due 10:00 EVENT-LOCAL (= 06:00 UTC in Dubai, not 07:00 as in İstanbul)
    const tasks = (await w.admin.get(`/api/tasks?projectId=${p.id}`)).body.items.filter((t: any) => t.source === 'rule' && t.dueAt);
    expect(tasks.length).toBeGreaterThan(0);
    for (const t of tasks) expect(new Date(t.dueAt).getUTCHours()).toBe(6);
    // programme: 09:00 in Dubai is 08:00 at the office
    const prog = (await w.clerk.post(`/api/projects/${p.id}/program/sessions`, { day: '2027-03-12', start: '09:00', end: '10:30', title: 'Açılış' })).body;
    expect(prog).toMatchObject({ eventTimezone: 'Asia/Dubai', timeDifference: '+1 sa' });
    expect(prog.sessions[0].agencyTime).toEqual({ day: '2027-03-12', start: '08:00', end: '09:30', dayShift: 0 });
    // explicit zone (New York, −8 h in March before US DST … 2027-03-12 is still EST: UTC−5 vs UTC+3) and an invalid one
    expect((await w.clerk.patch(`/api/projects/${p.id}/scope`, { eventTimezone: 'Mars/Olympus' })).body.error.code).toBe('INVALID_TIMEZONE');
    const ny = (await w.clerk.patch(`/api/projects/${p.id}/scope`, { eventTimezone: 'America/New_York' })).body;
    expect(ny).toMatchObject({ eventTimezone: 'America/New_York', eventTimezoneSource: 'project' });
    const prog2 = (await w.clerk.get(`/api/projects/${p.id}/program`)).body;
    expect(prog2.sessions[0].agencyTime).toEqual({ day: '2027-03-12', start: '17:00', end: '18:30', dayShift: 0 });
    // back to the country default; rule off → no second clock
    expect((await w.clerk.patch(`/api/projects/${p.id}/scope`, { eventTimezone: null })).body.eventTimezone).toBe('Asia/Dubai');
    await w.rules({ showAgencyTimeForForeignEvents: false });
    expect((await w.clerk.get(`/api/projects/${p.id}/program`)).body.sessions[0].agencyTime).toBeNull();
    // a domestic event has no second clock and the SLA stays in agency time
    const tr = await w.flow().intake();
    expect((await w.clerk.get(`/api/projects/${tr.id}/event-time`)).body).toMatchObject({ eventTimezone: 'Europe/Istanbul', differsFromAgency: false, offsetLabel: null });
  });

  it('V5C-03 kapora önce istisnaları: haftalık liste (gerekçe, isteyen, onaylayan, tutar, proje), hafta filtresi; haftalık raporda özet satırı; yalnız yönetici (+ mali müşavir)', async () => {
    const w = await makeWorld(S, 'v5c03');
    const p = await w.flow().signed({ customer: 'deposit' });
    const prep = await prepayOf(w, p.id);
    const ok = await w.finance.post('/api/finance/payment-requests', { entryId: prep.id, depositFirstReason: 'Otel blokeyi Cuma bırakacak; müşteri PO yolda' });
    expect(ok.status).toBe(200);
    let list = (await w.admin.get('/api/finance/deposit-exceptions')).body;
    expect(list.weekStart).toBe('2026-11-16');
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      entryId: prep.id, projectId: p.id, projectCode: expect.stringMatching(/^PRJ-/), supplierName: expect.any(String), currency: prep.currency,
      reason: expect.stringContaining('Otel blokeyi'), requestedBy: expect.any(String), decisionStatus: 'open', approvedBy: null,
    });
    expect(list.items[0].missingDeposit).toBeGreaterThan(0);
    expect(list.summary).toMatchObject({ count: 1, pending: 1, approved: 0, baseCurrency: 'EUR' });
    const c = await w.card('payment_approval', { entityId: prep.id });
    expect((await w.decide(c, 'approve')).status).toBe(200);
    list = (await w.admin.get('/api/finance/deposit-exceptions')).body;
    expect(list.items[0]).toMatchObject({ decisionStatus: 'approved', approvedBy: expect.any(String) });
    expect(list.items[0].approvedAt).toBeTruthy();
    // other weeks are empty; the weekly report carries the summary line
    expect((await w.admin.get('/api/finance/deposit-exceptions?weekStart=2026-11-09')).body.items).toEqual([]);
    expect((await w.admin.get('/api/finance/deposit-exceptions?weekStart=2026-11-18')).body.weekStart).toBe('2026-11-16'); // normalised to Monday
    const wr = (await w.admin.get('/api/reports/weekly?weekStart=2026-11-16')).body;
    expect(wr.depositExceptions).toMatchObject({ count: 1, approved: 1, pending: 0, baseCurrency: 'EUR' });
    expect(wr.depositExceptions.totalBase).toBeGreaterThan(0);
    expect((await w.admin.get('/api/reports/weekly?weekStart=2026-11-09')).body.depositExceptions.count).toBe(0);
    // admin only (and the read-only accountant — /api/finance/* allowlist)
    for (const who of ['clerk', 'finance', 'field'] as const) expect((await w.as[who].get('/api/finance/deposit-exceptions')).status).toBe(403);
    const email = `mm-${w.slug}@${w.slug}.test`;
    await ownerSql(`INSERT INTO users (tenant_id, email, password_hash, full_name, role) SELECT tenant_id, $2, password_hash, 'Mali Müşavir', 'accountant' FROM users WHERE id = $1`, [w.user('admin').id, email]);
    const mm = client(w.T.app, await login(w.T.app, email));
    expect((await mm.get('/api/finance/deposit-exceptions?weekStart=2026-11-16')).body.items).toHaveLength(1);
  });

  it('V5C-04 müşteri uyum kuralları saha ekstrasında: yasak kalem ve kişi başı limit uyarır (kayıt yine olur), yönetici bilgilendirilir; kural "engelle" derse ekstra girilmez', async () => {
    const w = await makeWorld(S, 'v5c04');
    const p = await w.flow().signed({ customer: 'trusted' });
    const cust = w.customer('trusted');
    const set = async (rules: any[]) => expect((await w.clerk.patch(`/api/customers/${cust}`, { rules: { complianceRules: rules } })).status).toBe(200);
    await set([
      { id: 'r1', type: 'forbidden_keyword', keyword: 'alkol', text: 'Etkinliklerde alkol yok' },
      { id: 'r2', type: 'max_per_person', amount: 50, currency: 'EUR', text: 'Kişi başı 50 EUR' },
      { id: 'r3', type: 'note', text: 'Refakatçi kabul edilmez' },
    ]);
    const x = (await w.field.post(`/api/projects/${p.id}/field-extras`, { description: 'Alkollü kokteyl servisi', amountTry: 2000 }));
    expect(x.status).toBe(200);
    const msgs = x.body.complianceWarnings.map((v: any) => v.message);
    expect(msgs.some((m: string) => /alkol/.test(m))).toBe(true);
    expect(msgs.some((m: string) => /Kişi başı harcama/.test(m))).toBe(true);
    expect(x.body.complianceWarnings.every((v: any) => v.type !== 'note')).toBe(true); // notes do not fire on extras
    // the list keeps the warning; the admin got a notification (within limits → no admin card)
    expect((await w.ops.get(`/api/projects/${p.id}/field-extras`)).body.items.find((e: any) => e.id === x.body.id).complianceWarnings).toHaveLength(2);
    const n = (await ownerSql(`SELECT title FROM notifications WHERE tenant_id = $1 AND entity_id = $2`, [w.t.tenantId, x.body.id]));
    expect(n.some((r: any) => /müşteri kuralına takılıyor/.test(r.title))).toBe(true);
    // above the limit → the admin card carries the warning
    const big = (await w.field.post(`/api/projects/${p.id}/field-extras`, { description: 'Ek alkol paketi', amountTry: 6000 })).body;
    const card = await w.card('field_extra', { entityId: big.id });
    expect(card.detail.complianceWarnings.join(' ')).toMatch(/alkol/);
    // the customer asked for a hard stop → refused (409), nothing recorded
    await set([{ id: 'r1', type: 'forbidden_keyword', keyword: 'alkol', text: 'Alkol yasak', enforcement: 'block' }]);
    const before = (await w.ops.get(`/api/projects/${p.id}/field-extras`)).body.items.length;
    const refused = await w.field.post(`/api/projects/${p.id}/field-extras`, { description: 'Alkol', amountTry: 100 });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('COMPLIANCE_BLOCKED');
    expect((await w.ops.get(`/api/projects/${p.id}/field-extras`)).body.items.length).toBe(before);
    // unrelated extra passes cleanly; agency default 'block' applies to rules without their own setting
    expect((await w.field.post(`/api/projects/${p.id}/field-extras`, { description: 'Ek su', amountTry: 100 })).body.complianceWarnings).toEqual([]);
    await set([{ id: 'r1', type: 'forbidden_keyword', keyword: 'kahve', text: 'Kahve yok' }]);
    await w.rules({ fieldExtraComplianceDefault: 'block' });
    expect((await w.field.post(`/api/projects/${p.id}/field-extras`, { description: 'Ek kahve', amountTry: 100 })).body.error.code).toBe('COMPLIANCE_BLOCKED');
    expect((await w.admin.patch('/api/rules', { fieldExtraComplianceDefault: 'maybe' })).body.error.code).toBe('INVALID_RULE_VALUE');
  });

  it('V5C-05 yurt dışı vergi kuralları taslak kalır: kapsam notunda "doğrulanmadı", teklif / ödeme engellenmez', async () => {
    const w = await makeWorld(S, 'v5c05');
    const p = await w.flow().intake(REQUEST_TEXT, { customer: 'trusted' })
      .step('abroad', async (w2, pp) => { await w2.clerk.patch(`/api/projects/${pp.id}/scope`, { eventCountry: 'DE' }); })
      .offers({ accommodation: { moda: 105, kalamis: 150 }, hall: { moda: 1300 } })
      .as('admin').quote().send().accept();
    const scope = (await w.clerk.get(`/api/projects/${p.id}/scope`)).body;
    expect(scope.outbound).toBe(true);
    expect(scope.taxNotes.length).toBeGreaterThan(0);
    expect(scope.taxNotes.every((n: any) => n.rule.verified === false)).toBe(true);
    expect(scope).toMatchObject({ eventTimezone: 'Europe/Berlin', timeDifference: '−2 sa' });
    expect((await p.project()).step).toBeGreaterThanOrEqual(4); // quote was sent + accepted: never blocked by a draft tax rule
  });
});

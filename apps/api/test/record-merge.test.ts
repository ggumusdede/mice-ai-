// v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı]) — merging two records that are BOTH already in the database:
// "Olası mükerrerler" (blind index for customers), admin only, the merged record is marked (never deleted), contacts repointed,
// history untouched, open projects only with the opt-in (→ documents stale), sensitive fields need an explicit choice, undo,
// RLS tenant isolation, lookups (inbound e-mail, blind index, intake) resolve to the survivor, DB guard against non-human actors.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { aiAuthorityOf } from '@mice/shared';
import { APP_URL, REQUEST_TEXT, appSql, quotableProject, client, clock, closeApp, login, makeApp, newTenant, ownerSql, resetClock, type Client, type TestApp } from './helpers.js';
import { signWebhook } from '../src/services/inbound/normalize.js';
import { CONTACT_PGP_OPTS, blindTokens, customerDataKeys } from '../src/lib/crypto.js';

const KEYS = customerDataKeys('test-guest-key');
let T: TestApp;
let t: Awaited<ReturnType<typeof newTenant>>;
let t2: Awaited<ReturnType<typeof newTenant>>;
let admin: Client;
let clerk: Client;
let admin2: Client;
let slug: string;
let secret: string;

beforeAll(async () => {
  resetClock();
  T = await makeApp();
  t = await newTenant('merge');
  t2 = await newTenant('merge2');
  admin = client(T.app, await login(T.app, t.users.admin.email));
  clerk = client(T.app, await login(T.app, t.users.clerk.email));
  admin2 = client(T.app, await login(T.app, t2.users.admin.email));
  slug = (await ownerSql('SELECT slug FROM tenants WHERE id = $1', [t.tenantId]))[0].slug;
  const ch = await admin.post('/api/inbound-channels', { channel: 'email' });
  expect(ch.status).toBe(200);
  secret = ch.body.secret;
});
afterAll(async () => {
  resetClock();
  await closeApp(T);
});

async function supplier(body: Record<string, unknown>): Promise<string> {
  const r = await admin.post('/api/suppliers', { kinds: ['accommodation'], city: 'İstanbul', ...body });
  expect(r.status).toBe(200);
  return r.body.id;
}
async function customer(body: Record<string, unknown>): Promise<string> {
  const r = await admin.post('/api/customers', body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.id;
}
/** business contact row: supplier contact plain, customer contact encrypted (K-1), blind index on both */
async function contact(tenantId: string, o: { name: string; email?: string; supplierId?: string; customerId?: string }): Promise<string> {
  const bidx = blindTokens(KEYS.bidx, { emails: [o.email] });
  const enc = !o.supplierId;
  return (await ownerSql(
    `INSERT INTO contacts (tenant_id, full_name, email, email_enc, supplier_id, customer_id, pii_bidx)
     VALUES ($1, $2, $3, CASE WHEN $4::text IS NULL THEN NULL ELSE pgp_sym_encrypt($4::text, $5, '${CONTACT_PGP_OPTS}') END, $6, $7, $8) RETURNING id`,
    [tenantId, o.name, enc ? null : o.email ?? null, enc ? o.email ?? null : null, KEYS.enc, o.supplierId ?? null, o.customerId ?? null, bidx]))[0].id;
}
async function project(customerId: string): Promise<string> {
  const r = await admin.post('/api/intake', { channel: 'email', body: REQUEST_TEXT, customerId });
  expect(r.status).toBe(200);
  return r.body.project.id;
}
async function doc(tenantId: string, projectId: string, kind = 'quote'): Promise<string> {
  return (await ownerSql(`INSERT INTO documents (tenant_id, project_id, kind, version) VALUES ($1, $2, $3, 1) RETURNING id`, [tenantId, projectId, kind]))[0].id;
}
const docStatus = async (id: string) => (await ownerSql('SELECT status FROM documents WHERE id = $1', [id]))[0].status;
const pairOf = (items: any[], a: string, b: string) => items.find((p) => (p.a.id === a && p.b.id === b) || (p.a.id === b && p.b.id === a));

describe('AI authority', () => {
  it('record_merge is on the forbidden list', () => {
    expect(aiAuthorityOf('record_merge')).toBe('forbidden');
  });
});

describe('Olası mükerrerler + admin only', () => {
  let supA: string;
  let supB: string;
  let custDup: string;
  beforeAll(async () => {
    supA = await supplier({ name: 'Lale Kongre Otel A.Ş.' });
    supB = await supplier({ name: 'LALE KONGRE HOTEL', district: 'Beyoğlu' });
    // same tax number as the seeded "Anadolu İlaç A.Ş." + a contact whose e-mail domain matches → found through the blind index
    custDup = await customer({ name: 'Anadolu İlaç Sanayi', shortCode: 'ANADOLU2', taxNumber: '1112223334', contacts: [{ name: 'Ali Kaya', email: `ali@anadolu-ilac.${t.domain}` }] });
  });

  it('suppliers: same name pair with reasons; no contact data in the list', async () => {
    const r = await admin.get('/api/merge/supplier/suggestions');
    expect(r.status).toBe(200);
    const p = pairOf(r.body.items, supA, supB);
    expect(p).toBeTruthy();
    expect(p.reasons).toContain('same_name_city');
    expect(p.confidence).toBe('exact');
    expect(JSON.stringify(r.body)).not.toMatch(/@/);
  });

  it('customers: matched via tax number / blind index (no decryption, no e-mail in the answer)', async () => {
    const r = await admin.get('/api/merge/customer/suggestions');
    const p = pairOf(r.body.items, t.customers.new, custDup);
    expect(p).toBeTruthy();
    expect(p.reasons).toEqual(['tax_no']);
    expect(JSON.stringify(r.body)).not.toContain(`anadolu-ilac.${t.domain}`);
  });

  it('non-admin gets 403 ADMIN_ONLY on every merge endpoint', async () => {
    for (const r of [
      await clerk.get('/api/merge/supplier/suggestions'),
      await clerk.get(`/api/merge/supplier/compare?a=${supA}&b=${supB}`),
      await clerk.post('/api/merge', { kind: 'supplier', survivorId: supA, mergedId: supB }),
      await clerk.get('/api/merge/history'),
      await clerk.post('/api/merge/dismiss', { kind: 'supplier', aId: supA, bId: supB }),
    ]) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('ADMIN_ONLY');
    }
  });

  it('compare sheet: side by side, both records in clear for the admin, the view is logged for encrypted customers', async () => {
    const r = await admin.get(`/api/merge/customer/compare?a=${t.customers.new}&b=${custDup}`);
    expect(r.status).toBe(200);
    const contacts = r.body.fields.find((f: any) => f.key === 'contacts');
    expect(JSON.stringify(contacts.a)).toContain(`selin@anadolu-ilac.${t.domain}`);
    expect(JSON.stringify(contacts.b)).toContain(`ali@anadolu-ilac.${t.domain}`);
    expect(r.body.fields.find((f: any) => f.key === 'taxNumber')).toMatchObject({ sensitive: true, same: true });
    const log = await ownerSql(`SELECT count(*)::int AS n FROM contact_access_log WHERE record_id = $1 AND action = 'reveal' AND detail->>'purpose' = 'merge_compare'`, [custDup]);
    expect(log[0].n).toBe(1);
    expect((await admin.get(`/api/merge/customer/compare?a=${custDup}&b=${custDup}`)).body.error.code).toBe('MERGE_SAME_RECORD');
  });

  it('"ayrı kayıtlar" removes a pair from the list', async () => {
    const x = await supplier({ name: 'Mimoza Otel' });
    const y = await supplier({ name: 'MİMOZA HOTEL' });
    expect(pairOf((await admin.get('/api/merge/supplier/suggestions')).body.items, x, y)).toBeTruthy();
    expect((await admin.post('/api/merge/dismiss', { kind: 'supplier', aId: y, bId: x })).status).toBe(200);
    expect(pairOf((await admin.get('/api/merge/supplier/suggestions')).body.items, x, y)).toBeFalsy();
  });
});

describe('supplier merge: sensitive fields, marker, lists, undo', () => {
  let a: string;
  let b: string;
  beforeAll(async () => {
    a = await supplier({ name: 'Zeytin Bahçesi Otel', email: 'info@zeytin.example.com' });
    b = await supplier({ name: 'ZEYTİN BAHÇESİ HOTEL', district: 'Ayvalık', iban: 'TR330006100519786457841326', phone: '+902665550000' });
  });

  it('IBAN on the other record is never auto-filled: 400 SENSITIVE_CHOICE_REQUIRED until chosen explicitly', async () => {
    const r = await admin.post('/api/merge', { kind: 'supplier', survivorId: a, mergedId: b });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('SENSITIVE_CHOICE_REQUIRED');
    expect(r.body.error.details.fields).toEqual(['iban']);
    // nothing changed
    expect((await ownerSql('SELECT merged_into, district FROM suppliers WHERE id = $1', [b]))[0].merged_into).toBeNull();
    expect((await ownerSql('SELECT district FROM suppliers WHERE id = $1', [a]))[0].district).toBeNull();
  });

  it('merge: survivor keeps its values, empty fields filled, the chosen IBAN taken; the other record is marked (not deleted) and audited', async () => {
    const r = await admin.post('/api/merge', { kind: 'supplier', survivorId: a, mergedId: b, choices: { iban: 'merged' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.changedFields.sort()).toEqual(['district', 'iban', 'phone']);
    expect(r.body.repointed).toEqual({});
    expect(r.body.undoAvailable).toBe(true);
    const s = (await ownerSql('SELECT name, email, district, iban, phone FROM suppliers WHERE id = $1', [a]))[0];
    expect(s).toMatchObject({ name: 'Zeytin Bahçesi Otel', email: 'info@zeytin.example.com', district: 'Ayvalık', iban: 'TR330006100519786457841326', phone: '+902665550000' });
    const m = (await ownerSql('SELECT merged_into, merged_by, merged_at, status FROM suppliers WHERE id = $1', [b]))[0];
    expect(m.merged_into).toBe(a);
    expect(m.merged_by).toBe(t.users.admin.id);
    expect(m.merged_at).toBeTruthy();
    expect(m.status).toBe('candidate');
    const audit = await ownerSql(`SELECT entity, action FROM audit_log WHERE (entity = 'suppliers' AND entity_id IN ($1, $2)) OR (entity = 'record_merges' AND entity_id = $3)`, [a, b, r.body.mergeId]);
    expect(audit.filter((x) => x.entity === 'suppliers' && x.action === 'update').length).toBeGreaterThanOrEqual(2);
    expect(audit.some((x) => x.entity === 'record_merges' && x.action === 'insert')).toBe(true);
  });

  it('merged record leaves lists / pickers by default; detail shows where it went', async () => {
    const list = (await admin.get('/api/suppliers')).body.items;
    expect(list.some((x: any) => x.id === b)).toBe(false);
    const all = (await admin.get('/api/suppliers?includeMerged=1')).body.items;
    expect(all.find((x: any) => x.id === b)).toMatchObject({ mergedInto: a, mergedIntoName: 'Zeytin Bahçesi Otel' });
    expect((await admin.get(`/api/suppliers/${b}`)).body).toMatchObject({ mergedInto: a, mergedIntoName: 'Zeytin Bahçesi Otel' });
    expect(pairOf((await admin.get('/api/merge/supplier/suggestions')).body.items, a, b)).toBeFalsy();
    // a merged record cannot be merged again
    const again = await admin.post('/api/merge', { kind: 'supplier', survivorId: b, mergedId: a, choices: { iban: 'survivor' } });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_MERGED');
  });

  it('a merged supplier cannot be used for new work even through the API / DB (MI007 → 409 RECORD_MERGED)', async () => {
    const q = await quotableProject(admin, t);
    const si = await ownerSql(`SELECT id FROM service_items WHERE tenant_id = $1 AND project_id = $2 LIMIT 1`, [t.tenantId, q.projectId]);
    expect(si).toHaveLength(1);
    await expect(appSql(t.tenantId, 'INSERT INTO rfqs (tenant_id, project_id, service_item_id, supplier_id) VALUES (app_tenant_id(), $1, $2, $3)', [q.projectId, si[0].id, b]))
      .rejects.toThrow(/birleştirilmiş/);
    const viaApi = await admin.post(`/api/items/${si[0].id}/rfqs`, { supplierIds: [b] });
    expect(viaApi.status).toBeGreaterThanOrEqual(400);
    // an active supplier still works
    await appSql(t.tenantId, 'INSERT INTO rfqs (tenant_id, project_id, service_item_id, supplier_id) VALUES (app_tenant_id(), $1, $2, $3)', [q.projectId, si[0].id, a]);
  });

  it('undo (nothing repointed): back to active, the audit stays, second undo refused', async () => {
    const h = (await admin.get(`/api/merge/history?kind=supplier&recordId=${b}`)).body.items;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ undoAvailable: true, survivorName: 'Zeytin Bahçesi Otel', mergedName: 'ZEYTİN BAHÇESİ HOTEL' });
    const u = await admin.post(`/api/merge/${h[0].id}/undo`);
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ undoAvailable: false, undoBlockedReason: 'undone' });
    expect((await ownerSql('SELECT merged_into, merged_at, merged_by FROM suppliers WHERE id = $1', [b]))[0]).toEqual({ merged_into: null, merged_at: null, merged_by: null });
    expect((await admin.get('/api/suppliers')).body.items.some((x: any) => x.id === b)).toBe(true);
    const again = await admin.post(`/api/merge/${h[0].id}/undo`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('MERGE_ALREADY_UNDONE');
    // the merge row and the audit trail remain
    expect((await ownerSql('SELECT undone_by FROM record_merges WHERE id = $1', [h[0].id]))[0].undone_by).toBe(t.users.admin.id);
    expect((await ownerSql(`SELECT count(*)::int AS n FROM audit_log WHERE entity = 'record_merges' AND entity_id = $1`, [h[0].id]))[0].n).toBe(2);
  });
});

describe('contacts: merge, repoint, undo rules', () => {
  let c1: string;
  let c2: string;
  let c3: string;
  let mergeC3: string;
  beforeAll(async () => {
    c1 = await contact(t.tenantId, { name: 'Ayşe Yılmaz', email: `ayse@moda.${t.domain}`, supplierId: t.suppliers.moda });
    c2 = await contact(t.tenantId, { name: 'Dr. Ayşe YILMAZ', email: `ayse@moda.${t.domain}`, supplierId: t.suppliers.moda });
    c3 = await contact(t.tenantId, { name: 'Ayşe Yılmaz', supplierId: t.suppliers.moda });
  });

  it('suggested (same e-mail / same name in the same company)', async () => {
    const items = (await admin.get('/api/merge/contact/suggestions')).body.items;
    expect(pairOf(items, c1, c2).reasons).toContain('email');
    expect(pairOf(items, c1, c3)).toBeTruthy();
  });

  it('merge c3 into c2: status merged + merged_into, hidden from the list, nothing repointed', async () => {
    const r = await admin.post('/api/merge', { kind: 'contact', survivorId: c2, mergedId: c3 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.undoAvailable).toBe(true);
    mergeC3 = r.body.mergeId;
    expect((await ownerSql('SELECT status, merged_into FROM contacts WHERE id = $1', [c3]))[0]).toEqual({ status: 'merged', merged_into: c2 });
    const list = (await admin.get(`/api/contacts?supplierId=${t.suppliers.moda}`)).body.items;
    expect(list.some((x: any) => x.id === c3)).toBe(false);
    const all = (await admin.get(`/api/contacts?supplierId=${t.suppliers.moda}&includeMerged=1`)).body.items;
    expect(all.find((x: any) => x.id === c3)).toMatchObject({ status: 'merged', mergedInto: c2, mergedIntoName: 'Dr. Ayşe YILMAZ' });
  });

  it('merge c2 into c1: links to c2 are repointed to c1 → undo is not offered', async () => {
    const r = await admin.post('/api/merge', { kind: 'contact', survivorId: c1, mergedId: c2 });
    expect(r.status).toBe(200);
    expect(r.body.repointed).toEqual({ mergedContacts: 1 });
    expect(r.body.undoAvailable).toBe(false);
    expect((await ownerSql('SELECT merged_into FROM contacts WHERE id = $1', [c3]))[0].merged_into).toBe(c1);
    const u = await admin.post(`/api/merge/${r.body.mergeId}/undo`);
    expect(u.status).toBe(409);
    expect(u.body.error.code).toBe('MERGE_UNDO_UNAVAILABLE');
    expect(u.body.error.details.reason).toBe('repointed');
    // the earlier merge into c2 cannot be undone either (its survivor is merged now)
    const u2 = await admin.post(`/api/merge/${mergeC3}/undo`);
    expect(u2.status).toBe(409);
    expect((await admin.get(`/api/merge/history?recordId=${c3}`)).body.items[0].undoBlockedReason).toBe('survivor_merged');
  });
});

describe('customer merge: history untouched, open-project opt-in, contacts repointed, lookups resolve to the survivor', () => {
  it('without the opt-in: every project (open and closed) stays on the merged record; its documents stay current', async () => {
    const z = await customer({ name: 'Zirve Lojistik A.Ş.', shortCode: 'ZIRVE' });
    const w = await customer({ name: 'ZİRVE LOJİSTİK', shortCode: 'ZIRVE2', city: 'İzmir' });
    const open = await project(w);
    const d = await doc(t.tenantId, open);
    const r = await admin.post('/api/merge', { kind: 'customer', survivorId: z, mergedId: w });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ repointed: {}, staleDocuments: 0, undoAvailable: true, changedFields: ['city'] });
    expect((await ownerSql('SELECT customer_id FROM projects WHERE id = $1', [open]))[0].customer_id).toBe(w);
    // marking the customer merged is not a data change for its documents
    expect(await docStatus(d)).toBe('current');
    // merged customers leave the list (and the import / intake name matching)
    expect((await admin.get('/api/customers')).body.items.some((c: any) => c.id === w)).toBe(false);
    expect((await admin.get('/api/customers?includeMerged=1')).body.items.find((c: any) => c.id === w)).toMatchObject({ mergedInto: z, mergedIntoName: 'Zirve Lojistik A.Ş.' });
  });

  it('with "açık projeleri de taşı": open project moves and its documents become stale; closed project + documents untouched; contacts move', async () => {
    const x = await customer({ name: 'Kuzey Enerji A.Ş.', shortCode: 'KUZEY' });
    const y = await customer({ name: 'KUZEY ENERJİ', shortCode: 'KUZEY2' });
    const open = await project(y);
    const closed = await project(y);
    await ownerSql(`UPDATE projects SET outcome = 'lost', lost_reason = 'test: kaybedildi' WHERE id = $1`, [closed]);
    const dOpen = await doc(t.tenantId, open);
    const dClosed = await doc(t.tenantId, closed);
    const ct = await contact(t.tenantId, { name: 'Deniz Kuzey', email: `deniz@kuzey.${t.domain}`, customerId: y });
    const cmp = await admin.get(`/api/merge/customer/compare?a=${x}&b=${y}`);
    expect(cmp.body.b).toMatchObject({ openProjects: 1, closedProjects: 1, linkedContacts: 1 });
    const r = await admin.post('/api/merge', { kind: 'customer', survivorId: x, mergedId: y, moveOpenProjects: true });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.repointed).toEqual({ projects: 1, contacts: 1 });
    expect(r.body.staleDocuments).toBe(1);
    expect(r.body.undoAvailable).toBe(false);
    const po = (await ownerSql('SELECT customer_id, customer_name FROM projects WHERE id = $1', [open]))[0];
    expect(po).toEqual({ customer_id: x, customer_name: 'Kuzey Enerji A.Ş.' });
    expect(await docStatus(dOpen)).toBe('stale');
    expect((await ownerSql('SELECT customer_id FROM projects WHERE id = $1', [closed]))[0].customer_id).toBe(y);
    expect(await docStatus(dClosed)).toBe('current');
    const c = (await ownerSql('SELECT customer_id, email, email_enc IS NOT NULL AS enc FROM contacts WHERE id = $1', [ct]))[0];
    expect(c).toEqual({ customer_id: x, email: null, enc: true });
    const u = await admin.post(`/api/merge/${r.body.mergeId}/undo`);
    expect(u.status).toBe(409);
    expect(u.body.error.code).toBe('MERGE_UNDO_UNAVAILABLE');
  });

  it('sensitive customer fields (billing address) need an explicit choice; encrypted contact data is merged encrypted', async () => {
    const p = await customer({ name: 'Güney Gıda A.Ş.', shortCode: 'GUNEY', billingAddress: 'A Cad. 1', contacts: [] });
    const q = await customer({ name: 'GÜNEY GIDA', shortCode: 'GUNEY2', billingAddress: 'B Sok. 2', email: `info@guney.${t.domain}`, contacts: [{ name: 'Can Güney', email: `can@guney.${t.domain}` }] });
    const r1 = await admin.post('/api/merge', { kind: 'customer', survivorId: p, mergedId: q });
    expect(r1.body.error.code).toBe('SENSITIVE_CHOICE_REQUIRED');
    expect(r1.body.error.details.fields).toEqual(['billingAddress']);
    const r = await admin.post('/api/merge', { kind: 'customer', survivorId: p, mergedId: q, choices: { billingAddress: 'survivor' } });
    expect(r.status).toBe(200);
    expect(r.body.changedFields.sort()).toEqual(['contacts', 'email']);
    const row = (await ownerSql('SELECT email, contacts, billing_address, pii_bidx FROM customers WHERE id = $1', [p]))[0];
    expect(row.email).toBeNull();
    expect(JSON.stringify(row.contacts)).not.toContain('@');
    expect(row.billing_address).toBe('A Cad. 1');
    expect(row.pii_bidx).toEqual(expect.arrayContaining(blindTokens(KEYS.bidx, { emails: [`can@guney.${t.domain}`] })));
    // the merge log keeps field names and choices, never values
    const log = (await ownerSql('SELECT changed_fields, choices FROM record_merges WHERE id = $1', [r.body.mergeId]))[0];
    expect(JSON.stringify(log)).not.toContain('@');
  });

  it('inbound e-mail from the merged customer\'s contact → the survivor; intake with the merged id → the survivor', async () => {
    const dup = await customer({ name: 'Anadolu İlaç Dağıtım', shortCode: 'ANADOLU3', contacts: [{ name: 'Veli Er', email: `veli@yeni-adres.${t.domain}` }] });
    expect((await admin.post('/api/merge', { kind: 'customer', survivorId: t.customers.new, mergedId: dup })).status).toBe(200);
    const body = { from: `veli@yeni-adres.${t.domain}`, subject: 'Yeni talep', text: REQUEST_TEXT, messageId: `<merge-${Date.now()}@mail.example.com>` };
    const raw = JSON.stringify(body);
    const ts = Math.floor(clock.now.getTime() / 1000);
    const res = await T.app.inject({
      method: 'POST', url: `/api/inbound/email/${slug}`, payload: raw,
      headers: { 'content-type': 'application/json', 'x-mice-timestamp': String(ts), 'x-mice-signature': `sha256=${signWebhook(secret, ts, raw)}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().kind).toBe('new_request');
    const inbound = (await ownerSql(`SELECT customer_id, project_id FROM inbound_messages WHERE tenant_id = $1 AND from_address = $2`, [t.tenantId, body.from]))[0];
    expect(inbound.customer_id).toBe(t.customers.new);
    expect((await ownerSql('SELECT customer_id FROM projects WHERE id = $1', [inbound.project_id]))[0].customer_id).toBe(t.customers.new);
    const viaIntake = await admin.post('/api/intake', { channel: 'email', body: REQUEST_TEXT, customerId: dup });
    expect(viaIntake.body.project.customerId).toBe(t.customers.new);
  });

  it('inbound e-mail from a merged supplier\'s address → linked to the surviving supplier', async () => {
    const keep = await supplier({ name: 'Defne Otel', email: `rez@defne.${t.domain}` });
    const old = await supplier({ name: 'DEFNE HOTEL', email: `eski@defne.${t.domain}` });
    expect((await admin.post('/api/merge', { kind: 'supplier', survivorId: keep, mergedId: old })).status).toBe(200);
    const body = { from: `eski@defne.${t.domain}`, subject: 'Fiyat listesi', text: 'Merhaba, güncel fiyatlarımız ektedir.', messageId: `<merge-s-${Date.now()}@mail.example.com>` };
    const raw = JSON.stringify(body);
    const ts = Math.floor(clock.now.getTime() / 1000);
    const res = await T.app.inject({
      method: 'POST', url: `/api/inbound/email/${slug}`, payload: raw,
      headers: { 'content-type': 'application/json', 'x-mice-timestamp': String(ts), 'x-mice-signature': `sha256=${signWebhook(secret, ts, raw)}` },
    });
    expect(res.statusCode).toBe(200);
    const inbound = (await ownerSql(`SELECT supplier_id FROM inbound_messages WHERE tenant_id = $1 AND from_address = $2`, [t.tenantId, body.from]))[0];
    expect(inbound.supplier_id).toBe(keep);
  });
});

describe('tenant isolation + DB guard', () => {
  it('another tenant\'s admin cannot see, compare or merge these records (RLS)', async () => {
    const a = await supplier({ name: 'Papatya Otel' });
    const b = await supplier({ name: 'PAPATYA HOTEL' });
    const sug = (await admin2.get('/api/merge/supplier/suggestions')).body.items;
    expect(JSON.stringify(sug)).not.toContain(a);
    expect((await admin2.get(`/api/merge/supplier/compare?a=${a}&b=${b}`)).status).toBe(404);
    expect((await admin2.post('/api/merge', { kind: 'supplier', survivorId: a, mergedId: b })).status).toBe(404);
    expect((await ownerSql('SELECT merged_into FROM suppliers WHERE id = $1', [b]))[0].merged_into).toBeNull();
    expect((await appSql(t2.tenantId, 'SELECT count(*)::int AS n FROM record_merges'))[0].n).toBe(0);
    expect((await appSql(t.tenantId, 'SELECT count(*)::int AS n FROM record_merges'))[0].n).toBeGreaterThan(0);
    const h2 = (await admin2.get('/api/merge/history')).body.items;
    expect(h2).toEqual([]);
  });

  it('a non-human actor cannot set a merge marker (MI006) and record_merges cannot be rewritten', async () => {
    const a = await supplier({ name: 'Begonya Otel' });
    const b = await supplier({ name: 'BEGONYA HOTEL' });
    const c = new pg.Client({ connectionString: APP_URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_type', 'ai', true)`, [t.tenantId]);
      await expect(c.query('UPDATE suppliers SET merged_into = $1, merged_at = now(), merged_by = $2 WHERE id = $3', [a, t.users.admin.id, b]))
        .rejects.toThrow(/yalnızca yönetici/);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
    const m = (await ownerSql('SELECT id FROM record_merges WHERE tenant_id = $1 LIMIT 1', [t.tenantId]))[0];
    await expect(appSql(t.tenantId, `UPDATE record_merges SET changed_fields = '{}' WHERE id = $1`, [m.id])).rejects.toThrow();
    await expect(appSql(t.tenantId, `DELETE FROM record_merges WHERE id = $1`, [m.id])).rejects.toThrow();
  });
});

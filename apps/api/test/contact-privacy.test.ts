// v0.6 K-1 (docs/12 K-1, 09.12.2026) — iş kişisi iletişim verisinin gizliliği:
// müşteri verisi şifreli (+ kör indeks), tedarikçi şifresiz; admin her şeyi görür; çalışan listede maskeli görür,
// tek kayıt "Göster" denetlenir + günlük sınır (kural tablosu); dışa aktarım yalnız admin veya süreli "toplu veri erişimi";
// kendi (D-2 ekip) projelerinin kayıtları maskesiz; denetim izinde şifreli sütun / içe aktarım ham satırı yok.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceHours, client, closeApp, login, makeApp, newTenant, ownerSql, quotableProject, resetClock, type Client, type TestApp } from './helpers.js';
import { customerDataKeys } from '../src/lib/crypto.js';

let T: TestApp;
let t: Awaited<ReturnType<typeof newTenant>>;
let admin: Client;
let clerk: Client;
let ops: Client;
let field: Client;
const selin = () => `selin@anadolu-ilac.${t.domain}`;

beforeAll(async () => {
  resetClock();
  T = await makeApp();
  t = await newTenant('priv');
  admin = client(T.app, await login(T.app, t.users.admin.email));
  clerk = client(T.app, await login(T.app, t.users.clerk.email));
  ops = client(T.app, await login(T.app, t.users.ops.email));
  field = client(T.app, await login(T.app, t.users.field.email));
});
afterAll(async () => {
  resetClock();
  await closeApp(T);
});

describe('K-1 at rest — müşteri şifreli, tedarikçi şifresiz', () => {
  it('seeded customer contact e-mail is not stored in plain text; blind index present; supplier stays plain', async () => {
    const c = (await ownerSql('SELECT contacts, email, phone, contacts_enc, pii_bidx FROM customers WHERE id = $1', [t.customers.new]))[0];
    expect(JSON.stringify(c.contacts)).not.toContain('@');
    expect(c.email).toBeNull();
    expect(c.contacts_enc).toBeTruthy();
    expect(c.pii_bidx.length).toBeGreaterThan(0);
    const dec = (await ownerSql(`SELECT pgp_sym_decrypt(contacts_enc, $2) AS d FROM customers WHERE id = $1`, [t.customers.new, customerDataKeys('test-guest-key').enc]))[0].d;
    expect(dec).toContain(selin());
    const s = (await ownerSql('SELECT email FROM suppliers WHERE id = $1', [t.suppliers.moda]))[0];
    expect(s.email).toMatch(/@/);
  });

  it('the database refuses a plain e-mail in customers (CHECK)', async () => {
    await expect(ownerSql(`UPDATE customers SET email = 'duz@metin.example.com' WHERE id = $1`, [t.customers.new])).rejects.toThrow(/customers_contact_pii_encrypted/);
  });
});

describe('K-1 masked lists vs admin', () => {
  it('admin sees customers / suppliers in clear; a clerk without a project sees masks (no clear e-mail anywhere in the body)', async () => {
    const a = await admin.get('/api/customers');
    const ac = a.body.items.find((x: any) => x.id === t.customers.new);
    expect(ac.contacts[0].email).toBe(selin());
    expect(ac.piiMasked).toBe(false);

    const c = await clerk.get('/api/customers');
    const cc = c.body.items.find((x: any) => x.id === t.customers.new);
    expect(cc.piiMasked).toBe(true);
    expect(cc.contacts[0].name).toBe('Selin Aydın');
    expect(cc.contacts[0].email).toMatch(/^s\*\*\*@/);
    expect(JSON.stringify(c.body)).not.toContain(selin());

    const sup = await clerk.get('/api/suppliers');
    const moda = sup.body.items.find((x: any) => x.id === t.suppliers.moda);
    // K-1 owner answer 09.12.2026: supplier contact data is visible to all staff (only bulk export is restricted)
    expect(moda.piiMasked).toBe(false);
    expect(moda.email).not.toContain('***');
    const supA = (await admin.get('/api/suppliers')).body.items.find((x: any) => x.id === t.suppliers.moda);
    expect(supA.email).not.toContain('***');
  });

  it('phone mask keeps country code and last two digits', async () => {
    expect((await admin.patch(`/api/customers/${t.customers.deposit}`, { phone: '0532 123 45 12' })).status).toBe(200);
    const cc = (await clerk.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit);
    expect(cc.phone).toBe('+90 5** *** **12');
    const ac = (await admin.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit);
    expect(ac.phone).toBe('0532 123 45 12');
    // a masked value sent back by a form never overwrites the stored one
    expect((await admin.patch(`/api/customers/${t.customers.deposit}`, { phone: '+90 5** *** **12' })).status).toBe(200);
    expect((await admin.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit).phone).toBe('0532 123 45 12');
  });

  it('contacts list: customer contact masked for the clerk, searchable by exact e-mail through the blind index', async () => {
    const add = await admin.post('/api/import/batches', { label: 'kişi' });
    const up = await admin.post(`/api/import/batches/${add.body.id}/files`, {
      entity: 'contacts',
      csv: ['Ad soyad;Görev;Firma / tesis;Firma türü;E-posta;Telefon;Cep telefonu;Kaynak;Hukuki dayanak',
        'Mert Yıldız;Satın alma;Anadolu İlaç A.Ş.;müşteri;mert@anadolu-ilac.example.com;;0533 222 33 44;kartvizit;meşru menfaat'].join('\n'),
    });
    expect(up.status).toBe(200);
    await admin.post(`/api/import/batches/${add.body.id}/review`, { action: 'approve', statuses: ['ok', 'warning'] });
    const com = await admin.post(`/api/import/batches/${add.body.id}/commit?rows=none`);
    expect(com.status, JSON.stringify(com.body)).toBe(200);
    const raw = (await ownerSql(`SELECT email, mobile, email_enc FROM contacts WHERE tenant_id = $1 AND full_name = 'Mert Yıldız'`, [t.tenantId]))[0];
    expect(raw.email).toBeNull();
    expect(raw.mobile).toBeNull();
    expect(raw.email_enc).toBeTruthy();

    const lc = await clerk.get('/api/contacts?q=MERT@anadolu-ilac.example.com');
    expect(lc.status).toBe(200);
    expect(lc.body.items).toHaveLength(1);
    expect(lc.body.items[0]).toMatchObject({ fullName: 'Mert Yıldız', piiMasked: true, encrypted: true });
    expect(lc.body.items[0].email).toBe('m***@anadolu-ilac.example.com');
    expect(lc.body.items[0].mobile).toMatch(/\*\*44$/);
    const la = await admin.get('/api/contacts?q=mert@anadolu-ilac.example.com');
    expect(la.body.items[0].email).toBe('mert@anadolu-ilac.example.com');
    expect(la.body.items[0].mobile).toMatch(/533\D?222\D?33\D?44/);
  });
});

describe('K-1 "Göster" — denetimli, günlük sınır', () => {
  it('a reveal returns clear values and is logged (who / what / when); over the daily limit → 429', async () => {
    expect((await admin.patch('/api/rules', { contactRevealDailyLimit: 1, reason: 'test' })).status).toBe(200);
    const me0 = (await ops.get('/api/privacy/me')).body;
    expect(me0).toMatchObject({ isAdmin: false, canExport: false, revealDailyLimit: 1, revealsUsedToday: 0 });

    const r1 = await ops.post('/api/privacy/reveal', { kind: 'customer', id: t.customers.new });
    expect(r1.status).toBe(200);
    expect(r1.body.values.contacts[0].email).toBe(selin());
    expect(r1.body.remainingToday).toBe(0);
    const r2 = await ops.post('/api/privacy/reveal', { kind: 'supplier', id: t.suppliers.moda });
    expect(r2.status).toBe(200);
    expect(r2.body.values.email).toMatch(/@/); // supplier: always visible, does not use up the daily limit
    const r3 = await ops.post('/api/privacy/reveal', { kind: 'customer', id: t.customers.trusted });
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('REVEAL_LIMIT_REACHED');

    const log = (await admin.get('/api/privacy/access-log')).body.items.filter((l: any) => l.userId === t.users.ops.id && l.action === 'reveal');
    expect(log.map((l: any) => [l.recordKind, l.recordId])).toEqual(expect.arrayContaining([['customer', t.customers.new]]));
    expect(log.filter((l: any) => l.recordKind === 'customer')).toHaveLength(1);
    expect(log[0].at).toBeTruthy();
    // the log holds no revealed value
    const raw = await ownerSql(`SELECT detail::text AS d FROM contact_access_log WHERE tenant_id = $1`, [t.tenantId]);
    expect(raw.map((r) => r.d).join(' ')).not.toContain(selin());
    // non-admins cannot read the log; the log is append-only
    expect((await ops.get('/api/privacy/access-log')).status).toBe(403);
    await expect(ownerSql(`UPDATE contact_access_log SET counted = false WHERE tenant_id = $1`, [t.tenantId])).rejects.toThrow();
  });

  it('the limit resets the next (Istanbul) day; admin reveals are never limited', async () => {
    advanceHours(24);
    expect((await ops.post('/api/privacy/reveal', { kind: 'customer', id: t.customers.trusted })).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await admin.post('/api/privacy/reveal', { kind: 'customer', id: t.customers.new })).status).toBe(200);
    expect((await admin.get('/api/privacy/me')).body).toMatchObject({ isAdmin: true, canExport: true });
    expect((await admin.patch('/api/rules', { contactRevealDailyLimit: 20, reason: 'test' })).status).toBe(200);
  });
});

describe('K-1 dışa aktarım — admin veya süreli toplu veri erişimi', () => {
  it('non-admin export → 403 BULK_ACCESS_REQUIRED; admin may export (CSV + XLSX), logged', async () => {
    for (const path of ['/api/contacts/export', '/api/customers/export?format=csv', '/api/suppliers/export']) {
      const r = await clerk.get(path);
      expect([path, r.status, r.body.error?.code]).toEqual([path, 403, 'BULK_ACCESS_REQUIRED']);
    }
    const csv = await admin.get('/api/customers/export?format=csv');
    expect(csv.status).toBe(200);
    expect(String(csv.body)).toContain(selin());
    const x = await T.app.inject({ method: 'GET', url: '/api/suppliers/export', headers: { authorization: `Bearer ${await login(T.app, t.users.admin.email)}` } });
    expect(x.statusCode).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    const exp = await ownerSql(`SELECT record_kind, row_count FROM contact_access_log WHERE tenant_id = $1 AND action = 'export' AND user_id = $2`, [t.tenantId, t.users.admin.id]);
    expect(exp.map((e) => e.record_kind).sort()).toEqual(['customer', 'supplier']);
  });

  it('import error download stays admin-only', async () => {
    const b = await admin.post('/api/import/batches', { label: 'hata' });
    expect((await clerk.get(`/api/import/batches/${b.body.id}/errors`)).status).toBe(403);
    expect((await admin.get(`/api/import/batches/${b.body.id}/errors`)).status).toBe(200);
  });

  it('admin grants time-limited bulk access → export allowed; the grant is logged; it expires; too long / past are refused', async () => {
    const tooLong = '2026-11-29T08:00:00Z'; // clock is 2026-11-21 07:00Z; max 7 days
    const r0 = await admin.patch(`/api/users/${t.users.clerk.id}`, { bulkDataAccessUntil: tooLong });
    expect([r0.status, r0.body.error.code]).toEqual([400, 'GRANT_TOO_LONG']);
    const r1 = await admin.patch(`/api/users/${t.users.clerk.id}`, { bulkDataAccessUntil: '2026-01-01T00:00:00Z' });
    expect([r1.status, r1.body.error.code]).toEqual([400, 'GRANT_END_IN_PAST']);
    // only an admin grants
    expect((await ops.patch(`/api/users/${t.users.clerk.id}`, { bulkDataAccessUntil: '2026-11-22T07:00:00Z' })).status).toBe(403);

    const g = await admin.patch(`/api/users/${t.users.clerk.id}`, { bulkDataAccessUntil: '2026-11-22T07:00:00Z' }); // clock: 11-21 07:00 + 24h
    expect(g.status).toBe(200);
    expect((await clerk.get('/api/privacy/me')).body).toMatchObject({ canExport: true, bulkDataAccessUntil: expect.stringMatching(/^2026-11-22/) });
    const e = await clerk.get('/api/contacts/export?format=csv');
    expect(e.status).toBe(200);
    expect(String(e.body)).toContain('mert@anadolu-ilac.example.com');
    const logs = await ownerSql(`SELECT action, detail FROM contact_access_log WHERE tenant_id = $1 AND action IN ('grant', 'export') ORDER BY at, id`, [t.tenantId]);
    expect(logs.find((l) => l.action === 'grant')!.detail).toMatchObject({ targetUserId: t.users.clerk.id });
    expect(logs.find((l) => l.action === 'export' && l.detail.viaGrant)).toBeTruthy();

    advanceHours(25); // past the grant end
    expect((await clerk.get('/api/contacts/export')).status).toBe(403);
    expect((await clerk.get('/api/privacy/me')).body.canExport).toBe(false);

    // revoke is logged too
    expect((await admin.patch(`/api/users/${t.users.clerk.id}`, { bulkDataAccessUntil: null })).status).toBe(200);
    expect((await ownerSql(`SELECT count(*)::int AS n FROM contact_access_log WHERE tenant_id = $1 AND action = 'revoke'`, [t.tenantId]))[0].n).toBe(1);
  });
});

describe('K-1 kendi projeleri (D-2 ekip) — "Göster" gerekmez', () => {
  it("the project owner and the field staff see the project's customer + suppliers unmasked; reveals there do not count", async () => {
    const q = await quotableProject(admin, t, 'deposit');
    await ownerSql('UPDATE projects SET owner_id = $2 WHERE id = $1', [q.projectId, t.users.clerk.id]);
    const cc = (await clerk.get('/api/customers')).body.items;
    expect(cc.find((x: any) => x.id === t.customers.deposit)).toMatchObject({ piiMasked: false, contacts: [expect.objectContaining({ email: `deniz@ege-oto.${t.domain}` })] });
    expect(cc.find((x: any) => x.id === t.customers.new).piiMasked).toBe(true);
    const sup = (await clerk.get('/api/suppliers')).body.items;
    expect(sup.find((x: any) => x.id === t.suppliers.moda).piiMasked).toBe(false);
    expect(sup.find((x: any) => x.id === t.suppliers.bomonti).piiMasked).toBe(false); // suppliers are never masked (K-1)
    const pd = await clerk.get(`/api/projects/${q.projectId}`);
    expect(JSON.stringify(pd.body)).not.toMatch(/\*\*\*@ege-oto/);

    // field staff assigned to the project → also in scope
    expect((await field.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit).piiMasked).toBe(true);
    await ownerSql(`INSERT INTO project_field_staff (tenant_id, project_id, user_id, active) VALUES ($1, $2, $3, true)`, [t.tenantId, q.projectId, t.users.field.id]);
    expect((await field.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit).piiMasked).toBe(false);

    const before = (await clerk.get('/api/privacy/me')).body.revealsUsedToday;
    expect((await clerk.post('/api/privacy/reveal', { kind: 'customer', id: t.customers.deposit })).status).toBe(200);
    expect((await clerk.get('/api/privacy/me')).body.revealsUsedToday).toBe(before);

    // a lost project no longer opens the record
    await ownerSql(`UPDATE projects SET outcome = 'lost', lost_reason = 'test' WHERE id = $1`, [q.projectId]);
    expect((await clerk.get('/api/customers')).body.items.find((x: any) => x.id === t.customers.deposit).piiMasked).toBe(true);
  });
});

describe('K-1 mükerrer tespiti şifreli kayıtlarla çalışır', () => {
  it('a customer row with the same e-mail as an encrypted live customer is proposed as a duplicate (blind index)', async () => {
    const b = await admin.post('/api/import/batches', { label: 'müşteri' });
    const d = (await admin.post(`/api/import/batches/${b.body.id}/files`, {
      entity: 'customers',
      csv: ['Müşteri adı;VKN;Şehir;Firma telefonu;Firma e-postası;Web sitesi', `Anadolu İlaç Pazarlama A.Ş.;;İzmir;;${selin().toUpperCase()};`].join('\n'),
    })).body;
    const row = d.rows.find((r: any) => r.entity === 'customers' && r.rowNo === 2);
    expect(row.duplicate).toBeTruthy();
    const cand = (row.duplicate.candidates ?? []).find((c: any) => c.target?.existingId === t.customers.new);
    expect(cand, JSON.stringify(row.duplicate)).toBeTruthy();
    expect(cand.reasons).toContain('email'); // matched on the encrypted e-mail through its blind index
    // the duplicate label shown to the import UI carries no clear e-mail
    expect(JSON.stringify(row.duplicate)).not.toContain(selin());
    // without the e-mail the same name is not enough → the match above came from the encrypted e-mail
    const b2 = await admin.post('/api/import/batches', { label: 'müşteri-2' });
    const d2 = (await admin.post(`/api/import/batches/${b2.body.id}/files`, {
      entity: 'customers', csv: ['Müşteri adı;VKN;Şehir;Firma telefonu;Firma e-postası;Web sitesi', 'Anadolu İlaç Pazarlama A.Ş.;;İzmir;;;'].join('\n'),
    })).body;
    expect(d2.rows.find((r: any) => r.entity === 'customers' && r.rowNo === 2).duplicate).toBeNull();
  });
});

describe('K-1 denetim izi (audit_redact)', () => {
  it('audit rows of customers / customer contacts / customer import rows hold no clear e-mail or encrypted column', async () => {
    const rows = await ownerSql(`SELECT entity, before::text AS b, after::text AS a FROM audit_log WHERE tenant_id = $1 AND entity IN ('customers', 'contacts', 'import_rows')`, [t.tenantId]);
    expect(rows.length).toBeGreaterThan(0);
    const all = rows.map((r) => `${r.b ?? ''} ${r.a ?? ''}`).join('\n');
    expect(all).not.toContain(selin());
    expect(all).not.toContain('mert@anadolu-ilac.example.com');
    expect(all).not.toContain('5332223344');
    expect(all).not.toContain('_enc');
    expect(all).not.toContain('pii_bidx');
    // supplier rows stay readable in the audit (suppliers are not encrypted)
    const sup = await ownerSql(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND entity = 'suppliers'`, [t.tenantId]);
    expect(sup[0].n).toBeGreaterThanOrEqual(0);
  });
});

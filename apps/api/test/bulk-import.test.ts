// v0.6 kuruluş veri yükü (≈ 20.000 kayıt; docs/14 §15a): kişi + firma şablonları, mükerrer önerisi ("birleştir / ayrı tut",
// insan kararı, sessiz birleştirme yok, silme yok), kuru çalıştırma sayıları, hatalı satır indirme, 20.000 satırlık dosya < 60 sn.
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appSql, client, closeApp, login, makeApp, newTenant, ownerSql, type Client, type TestApp } from './helpers.js';
import { customerDataKeys } from '../src/lib/crypto.js';

let T: TestApp;
let t: Awaited<ReturnType<typeof newTenant>>;
let tb: Awaited<ReturnType<typeof newTenant>>;
let admin: Client;
let adminB: Client;
let token: string;

const codes = (row: any) => row.issues.map((i: any) => i.code);
const byNo = (d: any, entity: string, rowNo: number) => d.rows.find((r: any) => r.entity === entity && r.rowNo === rowNo);

beforeAll(async () => {
  T = await makeApp();
  t = await newTenant('bulk');
  tb = await newTenant('bulkb');
  token = await login(T.app, t.users.admin.email);
  admin = client(T.app, token);
  adminB = client(T.app, await login(T.app, tb.users.admin.email));
});
afterAll(async () => closeApp(T));

describe('v0.6 templates', () => {
  it('kişi (contacts) template downloads with Turkish headers (XLSX + CSV); firma columns are on the Müşteriler template', async () => {
    const r = await T.app.inject({ method: 'GET', url: '/api/import/templates/contacts', headers: { authorization: `Bearer ${token}` } });
    expect(r.statusCode).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.rawPayload as unknown as ArrayBuffer);
    expect(wb.worksheets[0].name).toBe('Kisiler');
    const header = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual(expect.arrayContaining(['Ad soyad', 'Firma / tesis', 'E-posta', 'Cep telefonu', 'Hukuki dayanak']));
    const csv = await T.app.inject({ method: 'GET', url: '/api/import/templates/customers?format=csv', headers: { authorization: `Bearer ${token}` } });
    expect(csv.body).toContain('Firma telefonu;Firma e-postası;Web sitesi');
  });
});

describe('v0.6 duplicate proposals — birleştir / ayrı tut', () => {
  let batchId: string;
  let d: any;

  it('detects duplicates inside the file and against live records; nothing is merged without a human decision', async () => {
    batchId = (await admin.post('/api/import/batches', { label: 'kuruluş' })).body.id;
    const up = (entity: string, csv: string) => admin.post(`/api/import/batches/${batchId}/files`, { entity, csv });
    expect((await up('suppliers', [
      'Tedarikçi adı;VKN;Şehir;Hizmet türleri;E-posta;Telefon',
      'Yalı Konak Otel;1234567890;İstanbul;konaklama;satis@yalikonak.example.com;0216 111 22 33', // 2 new
      'YALI KONAK HOTEL A.Ş.;;istanbul;konaklama;;', // 3 exact in-file (same name + city) → decision
      'Yali Konakk;;İstanbul;konaklama;;(0216) 111-2233', // 4 probable in-file (similar name + phone) → decision
      'MODA SAHİL OTEL A.Ş.;;İstanbul;konaklama;;', // 5 exact live (seeded Moda Sahil Otel) → proposed "birleştir"
    ].join('\n'))).status).toBe(200);
    expect((await up('customers', [
      'Müşteri adı;VKN;Şehir;Firma telefonu;Firma e-postası;Web sitesi',
      'Deniz Lojistik A.Ş.;;İzmir;0232 444 55 66;INFO@denizlojistik.example.com;https://www.denizlojistik.example.com/',
      'Deniz Lojistik Ltd. Şti.;;İzmir;;;', // exact in-file
    ].join('\n'))).status).toBe(200);
    d = (await up('contacts', [
      'Ad soyad;Görev;Firma / tesis;Firma türü;E-posta;Telefon;Cep telefonu;Kaynak;Hukuki dayanak',
      'Ayşe Yılmaz;Satış Müdürü;Yalı Konak Otel;tedarikçi;ayse@yalikonak.example.com;;0532 111 22 33;kartvizit;meşru menfaat', // 2
      'Dr. AYŞE YILMAZ;;Yalı Konak Otel;;AYSE@yalikonak.example.com;;;fuar;', // 3 exact (same e-mail) in-file
      'Mehmet Kaya;Muhasebe;Deniz Lojistik A.Ş.;müşteri;mehmet@denizlojistik.example.com;;;;', // 4
      'Selin Ak;;Bilinmeyen Firma;;selin@ak.example.com;;;;', // 5 org not found → warning, imported unlinked
      ';;;;yok@example.com;;;;', // 6 error: name missing
      'Can Er;;;;bozuk-eposta;12;;;bilmiyorum', // 7 error: legal basis
    ].join('\n'))).body;

    expect(byNo(d, 'suppliers', 2).duplicate).toBeNull();
    const s3 = byNo(d, 'suppliers', 3);
    expect(s3.duplicate).toMatchObject({ pending: true, decision: null, candidates: [{ target: { stagedRowId: byNo(d, 'suppliers', 2).id }, rowNo: 2, confidence: 'exact' }] });
    expect(codes(s3)).toContain('DUPLICATE_DECISION_NEEDED');
    expect(s3.status).toBe('warning');
    const s4 = byNo(d, 'suppliers', 4);
    expect(s4.duplicate.candidates[0]).toMatchObject({ confidence: 'probable', reasons: expect.arrayContaining(['phone']) });
    expect(s4.duplicate.candidates[0].reasonText).toContain('aynı telefon');
    const s5 = byNo(d, 'suppliers', 5);
    expect(s5.duplicate).toMatchObject({ pending: false, decision: 'merge', defaulted: true, target: { existingId: t.suppliers.moda } });
    expect(s5.resolved.existingId).toBe(t.suppliers.moda);
    expect(codes(s5)).toContain('EXISTING_RECORD');
    expect(byNo(d, 'customers', 3).duplicate.pending).toBe(true);
    expect(byNo(d, 'customers', 2).data).toMatchObject({ companyPhone: '+902324445566', companyEmail: 'info@denizlojistik.example.com', website: 'www.denizlojistik.example.com' });
    // contacts: organisation resolved from this batch, KVKK basis, E.164, e-mail duplicate
    const c2 = byNo(d, 'contacts', 2);
    expect(c2.resolved.supplier.stagedRowId).toBe(byNo(d, 'suppliers', 2).id);
    expect(c2.data).toMatchObject({ mobile: '+905321112233', legalBasis: 'legitimate_interest', source: 'kartvizit' });
    expect(byNo(d, 'contacts', 3).duplicate.candidates[0]).toMatchObject({ confidence: 'exact', reasons: expect.arrayContaining(['email']) });
    expect(byNo(d, 'contacts', 4).resolved.customer.stagedRowId).toBe(byNo(d, 'customers', 2).id);
    expect(codes(byNo(d, 'contacts', 5))).toContain('ORGANIZATION_NOT_FOUND');
    expect(codes(byNo(d, 'contacts', 6))).toContain('REQUIRED');
    expect(codes(byNo(d, 'contacts', 7))).toEqual(expect.arrayContaining(['UNKNOWN_LEGAL_BASIS', 'INVALID_EMAIL', 'INVALID_PHONE']));
    // dry-run preview
    expect(d.batch.summary.preview).toMatchObject({ new: 5, merge: 1, duplicatePending: 4, error: 2, rejected: 0 });
    expect(d.batch.summary.preview.byEntity.contacts).toMatchObject({ new: 3, duplicatePending: 1, error: 2 });
  });

  it('a pending proposal blocks approval and commit; bulk approve skips it', async () => {
    const s3 = byNo(d, 'suppliers', 3);
    const one = await admin.post(`/api/import/batches/${batchId}/review`, { action: 'approve', rowIds: [s3.id] });
    expect(one.status).toBe(409);
    expect(one.body.error.code).toBe('DUPLICATE_DECISION_NEEDED');
    d = (await admin.post(`/api/import/batches/${batchId}/review`, { action: 'approve', statuses: ['ok', 'warning'] })).body;
    expect(byNo(d, 'suppliers', 3).review).toBe('pending');
    expect(byNo(d, 'suppliers', 5).review).toBe('approved'); // defaulted live match: the human approved the visible proposal
    const c = await admin.post(`/api/import/batches/${batchId}/commit`);
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('DUPLICATES_UNDECIDED');
    const bad = await admin.post(`/api/import/batches/${batchId}/duplicates`, { decisions: [{ rowId: s3.id, action: 'merge', target: { existingId: t.suppliers.kalamis } }] });
    expect(bad.body.error.code).toBe('INVALID_MERGE_TARGET');
  });

  it('decisions: "kesin eşleşmeleri birleştir" (bulk, still a click), "ayrı tut", explicit merge; audited per row', async () => {
    d = (await admin.post(`/api/import/batches/${batchId}/duplicates`, { mergeExact: true })).body;
    expect(byNo(d, 'suppliers', 3).duplicate).toMatchObject({ decision: 'merge', pending: false });
    expect(byNo(d, 'suppliers', 3).resolved.mergeInto.stagedRowId).toBe(byNo(d, 'suppliers', 2).id);
    expect(byNo(d, 'customers', 3).duplicate.decision).toBe('merge');
    expect(byNo(d, 'contacts', 3).duplicate.decision).toBe('merge');
    expect(byNo(d, 'suppliers', 4).duplicate.pending).toBe(true); // probable: never merged in bulk
    const s4 = byNo(d, 'suppliers', 4);
    d = (await admin.post(`/api/import/batches/${batchId}/duplicates`, { decisions: [{ rowId: s4.id, action: 'separate' }] })).body;
    expect(codes(byNo(d, 'suppliers', 4))).toContain('KEEP_SEPARATE');
    const audit = await ownerSql(`SELECT actor_id, after FROM audit_log WHERE tenant_id = $1 AND entity = 'import_rows' AND entity_id = $2 AND action = 'update' ORDER BY at`, [t.tenantId, s4.id]);
    expect(audit.some((a) => a.after.dup_decision === 'separate' && a.actor_id === t.users.admin.id)).toBe(true);
    // paged rows: problems first; duplicate filter
    const page = (await admin.get(`/api/import/batches/${batchId}/rows?limit=3`)).body;
    expect(page.total).toBe(d.rows.length);
    expect(page.items.map((r: any) => r.status)).toEqual(['error', 'error', 'warning']);
    expect((await admin.get(`/api/import/batches/${batchId}/rows?duplicate=pending`)).body.total).toBe(0);
    expect((await admin.get(`/api/import/batches/${batchId}?rows=none`)).body.rows).toEqual([]);
  });

  it('error rows download with their original columns + reason (fix → upload again)', async () => {
    const r = await T.app.inject({ method: 'GET', url: `/api/import/batches/${batchId}/errors?format=csv`, headers: { authorization: `Bearer ${token}` } });
    expect(r.statusCode).toBe(200);
    const lines = r.body.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Tür;Satır;Ad soyad;Görev;Firma / tesis;Firma türü;E-posta;Telefon;Cep telefonu;Kaynak;Hukuki dayanak;Hata açıklaması');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain('Hukuki dayanak');
  });

  it('commit: merged rows create nothing new, fill empty fields of the survivor; nothing deleted', async () => {
    d = (await admin.post(`/api/import/batches/${batchId}/review`, { action: 'approve', statuses: ['ok', 'warning'] })).body;
    const c = await admin.post(`/api/import/batches/${batchId}/commit?rows=none`);
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.rows).toEqual([]);
    expect(c.body.batch.summary.committed).toMatchObject({
      suppliers: { created: 2, linked: 1, merged: 1 }, customers: { created: 1, linked: 0, merged: 1 }, contacts: { created: 3, linked: 0, merged: 1 },
    });
    const sup = await ownerSql(`SELECT id, name, phone, email, import_batch_id FROM suppliers WHERE tenant_id = $1 AND import_batch_id = $2 ORDER BY name`, [t.tenantId, batchId]);
    expect(sup.map((s) => s.name).sort()).toEqual(['Yali Konakk', 'Yalı Konak Otel'].sort());
    const contacts = await ownerSql(`SELECT * FROM contacts WHERE tenant_id = $1 ORDER BY full_name`, [t.tenantId]);
    expect(contacts.map((x) => x.full_name)).toEqual(['Ayşe Yılmaz', 'Mehmet Kaya', 'Selin Ak']);
    const ayse = contacts[0];
    expect(ayse).toMatchObject({ email: 'ayse@yalikonak.example.com', mobile: '+905321112233', job_title: 'Satış Müdürü', legal_basis: 'legitimate_interest', status: 'active', import_batch_id: batchId });
    expect(ayse.supplier_id).toBe(sup.find((s) => s.name === 'Yalı Konak Otel')!.id);
    expect(contacts[1].customer_id).toBeTruthy();
    expect(contacts[2]).toMatchObject({ supplier_id: null, customer_id: null, organization_name: 'Bilinmeyen Firma' });
    const rows = (await admin.get(`/api/import/batches/${batchId}`)).body.rows;
    const merged = rows.find((r: any) => r.entity === 'contacts' && r.rowNo === 3);
    expect(merged).toMatchObject({ committedAction: 'merged', committedEntityId: ayse.id });
    const cust = await ownerSql(`SELECT * FROM customers WHERE tenant_id = $1 AND import_batch_id = $2`, [t.tenantId, batchId]);
    expect(cust).toHaveLength(1);
    // v0.6 K-1: customer e-mail / phone encrypted at rest (plain column empty), readable with the derived key, blind index set
    expect(cust[0]).toMatchObject({ city: 'İzmir', phone: null, email: null, website: 'www.denizlojistik.example.com' });
    const dec = await ownerSql(`SELECT pgp_sym_decrypt(phone_enc, $2) AS phone, cardinality(pii_bidx) AS n FROM customers WHERE id = $1`, [cust[0].id, customerDataKeys('test-guest-key').enc]);
    expect(dec[0].phone).toBe('+902324445566');
    expect(dec[0].n).toBeGreaterThan(0);
    // customer / unlinked contacts: encrypted; the supplier contact (Ayşe) stays plain (K-1)
    expect(contacts[1]).toMatchObject({ email: null, phone: null, mobile: null });
    expect(contacts[1].email_enc ?? contacts[1].phone_enc ?? contacts[1].mobile_enc).toBeTruthy();
    const audit = await ownerSql(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND entity = 'contacts' AND action = 'insert'`, [t.tenantId]);
    expect(audit[0].n).toBe(3);
    await expect(appSql(t.tenantId, 'DELETE FROM contacts WHERE id = $1', [ayse.id])).rejects.toThrow();
    // merged status needs a survivor + who/when (no silent merges in the data either)
    await expect(appSql(t.tenantId, `UPDATE contacts SET status = 'merged' WHERE id = $1`, [ayse.id])).rejects.toThrow();
  });

  it('contacts are tenant-isolated (RLS)', async () => {
    expect((await appSql(t.tenantId, 'SELECT count(*)::int AS n FROM contacts'))[0].n).toBe(3);
    expect((await appSql(tb.tenantId, 'SELECT count(*)::int AS n FROM contacts'))[0].n).toBe(0);
    expect((await appSql(null, 'SELECT count(*)::int AS n FROM contacts'))[0].n).toBe(0);
    expect((await adminB.get(`/api/import/batches/${batchId}/rows`)).status).toBe(404);
  });
});

describe('v0.6 volume — 20.000 rows', () => {
  const N = 20_000;
  // per 100 rows: #1 error (name missing), #50 same e-mail as #40 (in-file exact), #70 e-mail of an existing contact (live exact)
  const row = (i: number) => {
    const k = i % 100;
    const email = k === 50 ? `kisi${i - 10}@firma${Math.floor((i - 10) / 500)}.example.com`
      : k === 70 ? `mevcut${Math.floor(i / 100) % 100}@eski.example.com`
        : `kisi${i}@firma${Math.floor(i / 500)}.example.com`;
    return [k === 1 ? '' : `Kişi ${i.toString(36).toUpperCase()} Soyad${i}`, 'Satış', '', '', email, '', '', 'eski CRM', ''].join(';');
  };
  const header = 'Ad soyad;Görev;Firma / tesis;Firma türü;E-posta;Telefon;Cep telefonu;Kaynak;Hukuki dayanak';
  const csv = [header, ...Array.from({ length: N }, (_, i) => row(i))].join('\n');

  it('upload + dry-run counts + decisions + commit of a 20.000-row file in < 60 s, re-run is idempotent', async () => {
    // 100 contacts already in the system (an earlier small load)
    const pre = (await admin.post('/api/import/batches', { label: 'önceki' })).body.id;
    await admin.post(`/api/import/batches/${pre}/files?rows=none`, { entity: 'contacts', csv: [header, ...Array.from({ length: 100 }, (_, j) => `Eski Kişi ${j};;;;mevcut${j}@eski.example.com;;;;`)].join('\n') });
    await admin.post(`/api/import/batches/${pre}/review?rows=none`, { action: 'approve', statuses: ['ok', 'warning'] });
    expect((await admin.post(`/api/import/batches/${pre}/commit?rows=none`)).status).toBe(200);

    const t0 = Date.now();
    const b = (await admin.post('/api/import/batches', { label: '20k' })).body.id;
    const up = await admin.post(`/api/import/batches/${b}/files?rows=none`, { entity: 'contacts', fileName: 'kisiler.csv', csv });
    expect(up.status, JSON.stringify(up.body).slice(0, 300)).toBe(200);
    const tUpload = Date.now() - t0;
    expect(up.body.rows).toEqual([]);
    expect(up.body.files[0].rowCount).toBe(N);
    expect(up.body.batch.summary.preview).toMatchObject({ new: 19_400, merge: 200, duplicatePending: 200, error: 200 });
    const errs = (await admin.get(`/api/import/batches/${b}/rows?status=error&limit=500`)).body;
    expect(errs.total).toBe(200);
    expect(errs.items.every((r: any) => r.rowNo % 100 === 3)).toBe(true); // file row = index + 2
    const dec = await admin.post(`/api/import/batches/${b}/duplicates?rows=none`, { mergeExact: true });
    expect(dec.body.batch.summary.preview).toMatchObject({ new: 19_400, merge: 400, duplicatePending: 0, error: 200 });
    await admin.post(`/api/import/batches/${b}/review?rows=none`, { action: 'approve', statuses: ['ok', 'warning'] });
    const c = await admin.post(`/api/import/batches/${b}/commit?rows=none`);
    expect(c.status, JSON.stringify(c.body).slice(0, 300)).toBe(200);
    const total = Date.now() - t0;
    console.log(`20k contacts: upload+validate ${(tUpload / 1000).toFixed(1)} s, total ${(total / 1000).toFixed(1)} s`);
    // target ≈ 60 s on a developer machine (K-1 encryption included: ~53 s alone); CI / parallel runs get headroom
    expect(total).toBeLessThan(Number(process.env.BULK_IMPORT_MAX_MS ?? 120_000));
    expect(c.body.batch.summary.committed.contacts).toEqual({ created: 19_400, linked: 200, merged: 200 });
    expect((await ownerSql(`SELECT count(*)::int AS n FROM contacts WHERE tenant_id = $1 AND import_batch_id = $2`, [t.tenantId, b]))[0].n).toBe(19_400);

    // re-run: the same file again → refused; the same rows in a new file → every row links to what is already there
    const b2 = (await admin.post('/api/import/batches', { label: 'tekrar' })).body.id;
    const same = await admin.post(`/api/import/batches/${b2}/files?rows=none`, { entity: 'contacts', fileName: 'kisiler.csv', csv });
    expect(same.body.error.code).toBe('DUPLICATE_FILE');
    const again = await admin.post(`/api/import/batches/${b2}/files?rows=none`, { entity: 'contacts', fileName: 'kisiler2.csv', csv: csv + '\n' });
    expect(again.body.batch.summary.preview).toMatchObject({ new: 0, merge: 19_800, duplicatePending: 0, error: 200 });
    await admin.post(`/api/import/batches/${b2}/abandon`, { reason: 'test' });
  }, 180_000);
});

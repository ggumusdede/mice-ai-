// v0.6 L-2 (additive): server-built texts carry stable keys next to the Turkish text — decision `titleKey` + `titleParams`,
// document `staleInfo`, DOCUMENT_STALE alert `params`, import issue `params` (the web translates them; Turkish text unchanged).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, closeApp, login, makeApp, newTenant, quotableProject, twoOptions, type Client, type TestApp } from './helpers.js';

let T: TestApp;
let t: Awaited<ReturnType<typeof newTenant>>;
let admin: Client;
let clerk: Client;

beforeAll(async () => {
  T = await makeApp();
  t = await newTenant('srvtext');
  admin = client(T.app, await login(T.app, t.users.admin.email));
  clerk = client(T.app, await login(T.app, t.users.clerk.email));
});
afterAll(async () => closeApp(T));

describe('structured server texts', () => {
  it('decision card: Turkish summary unchanged + titleKey/titleParams; stale document: staleInfo + alert params', async () => {
    const q = await quotableProject(clerk, t);
    const r = await clerk.post(`/api/projects/${q.projectId}/quotes`, twoOptions(q, 0.25));
    const dec = (await admin.get('/api/decisions')).body.items.find((d: any) => d.kind === 'quote_approval' && d.entityId === r.body.id);
    expect(dec.summary).toMatch(/^PRJ-.* v1: /);
    expect(dec.titleKey).toBe('quote.approval');
    expect(dec.titleParams).toMatchObject({ version: 1, revision: 0 });
    expect(JSON.parse(dec.titleParams.options)).toHaveLength(2);

    await admin.patch(`/api/items/${q.hallItemId}`, { description: 'Salon (tiyatro, 90 kişi)' });
    const docs = (await clerk.get(`/api/projects/${q.projectId}/documents`)).body.items;
    const stale = docs.find((d: any) => d.status === 'stale');
    expect(stale.staleReason).toMatch(/^service_item değişti: /);
    expect(stale.staleInfo).toMatchObject({ kind: 'changed', entity: 'service_item', fields: expect.arrayContaining(['description']) });
    const detail = (await clerk.get(`/api/projects/${q.projectId}`)).body;
    const alert = detail.alerts.find((a: any) => a.code === 'DOCUMENT_STALE');
    expect(alert.message).toContain('belgesi eski: service_item değişti');
    expect(alert.params).toMatchObject({ staleKind: 'changed', entity: 'service_item' });
    expect(alert.params.fields).toContain('description');
  });

  it('import issues keep the Turkish message and add code + params', async () => {
    const batchId = (await admin.post('/api/import/batches', { label: 'L-2' })).body.id;
    const up = await admin.post(`/api/import/batches/${batchId}/files`, { entity: 'suppliers', csv: ['Tedarikçi adı;Şehir;Hizmet türleri;Kapasite', 'Otel X;İstanbul;konaklama;-5'].join('\n') });
    expect(up.status).toBe(200);
    const d = (await admin.get(`/api/import/batches/${batchId}`)).body;
    const issue = d.rows[0].issues.find((i: any) => i.code === 'NEGATIVE');
    expect(issue.message).toBe('Kapasite 0 veya üstü olmalı');
    expect(issue.params).toEqual({ label: 'Kapasite', min: 0 });
    expect(issue.field).toBe('capacity_pax');
  });
});

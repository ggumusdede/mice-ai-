// Senaryo 26 — PRD v0.5 §20.11 program + §20.13 SSO.
//  Program: ops Operasyon sekmesinde saat saat oturum ekler → listede görünür; program belgesi veriden üretilir, oturum iptali belgeyi
//  "eski" yapar. SSO: bu betik sahte bir OpenID sağlayıcısı (IdP) başlatır; API SSO_GOOGLE_AUTH_URL / SSO_GOOGLE_TOKEN_URL ile ona
//  yönlendirilmişse "Google ile giriş" → IdP → /giris/sso?code → uygulama (ops@demo.test). Yapılandırılmamışsa yalnız SSO adımı atlanır.
import http from 'node:http';
import { scenario, step, as, expect, must, shot, BASE, RUN, newPage, notes } from '../lib/harness.mjs';
import { createProject } from '../lib/setup.mjs';

const IDP_PORT = Number(process.env.SSO_E2E_IDP_PORT ?? 4599);
const SSO_EMAIL = process.env.SSO_E2E_EMAIL ?? 'ops@demo.test';

function mockIdp() {
  const codes = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, `http://localhost:${IDP_PORT}`);
    if (u.pathname === '/authorize') {
      const code = `c${Math.random().toString(36).slice(2)}`;
      codes.set(code, { nonce: u.searchParams.get('nonce'), aud: u.searchParams.get('client_id') });
      const back = new URL(u.searchParams.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', u.searchParams.get('state'));
      res.writeHead(302, { Location: back.toString() }).end();
      return;
    }
    if (u.pathname === '/token' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const c = codes.get(new URLSearchParams(body).get('code'));
        if (!c) { res.writeHead(400).end('{}'); return; }
        const claims = { iss: 'https://accounts.google.com', aud: c.aud, exp: Math.floor(Date.now() / 1000) + 600, nonce: c.nonce, email: SSO_EMAIL, email_verified: true };
        const idToken = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ access_token: 'at', id_token: idToken, token_type: 'Bearer' }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((ok) => server.listen(IDP_PORT, () => ok(server)));
}

await scenario('26-sso-programme', async () => {
  const ops = await as('ops@demo.test', 'ops');
  const p = await createProject(ops, { customer: `Program ${RUN}` });
  const proj = (await must(ops, 'GET', `/projects/${p.projectId}`)).project;

  await step('Ops adds an hour-by-hour session in the Operations tab', async () => {
    await ops.goto(`${BASE}/projeler/${p.projectId}/operations`);
    const card = ops.locator('.card', { hasText: 'Program (saat saat)' });
    // the add form is collapsed behind one button (UX: advanced fields folded)
    await card.getByRole('button', { name: 'Oturum ekle', exact: true }).click();
    await card.getByLabel('Gün').fill(proj.startDate);
    await card.getByLabel('Başlangıç').fill('09:30');
    await card.getByLabel('Bitiş').fill('10:15');
    await card.getByLabel('Oturum başlığı').fill(`Açılış ${RUN}`);
    await card.getByRole('button', { name: 'Oturumu kaydet' }).click();
    await card.getByText(`09:30–10:15 · Açılış ${RUN}`).waitFor();
    await shot(ops, 'program', true);
  });

  await step('Program document from data; cancelling a session makes it stale', async () => {
    await must(ops, 'POST', `/projects/${p.projectId}/documents`, { kind: 'program' });
    let doc = (await must(ops, 'GET', `/projects/${p.projectId}/documents`)).items.find((d) => d.kind === 'program');
    expect(doc.status === 'current', `program current (${doc.status})`);
    const s = (await must(ops, 'GET', `/projects/${p.projectId}/program`)).sessions[0];
    await must(ops, 'PATCH', `/program/sessions/${s.id}`, { status: 'cancelled' });
    doc = (await must(ops, 'GET', `/projects/${p.projectId}/documents`)).items.find((d) => d.kind === 'program');
    expect(doc.status === 'stale', `program stale after change (${doc.status})`);
  });

  await step('SSO: Google ile giriş (mock IdP) → app', async () => {
    const prov = await must(ops, 'GET', '/auth/sso/providers', undefined, { auth: false });
    if (!prov.items.find((x) => x.provider === 'google')?.enabled) { notes.push('SSO not configured on the API — SSO step skipped'); return; }
    const server = await mockIdp();
    try {
      const page = await newPage('sso', true);
      await page.goto(`${BASE}/giris`);
      await page.getByRole('button', { name: 'Google ile giriş' }).click();
      await page.waitForURL((u) => !u.pathname.startsWith('/giris'), { timeout: 20_000 });
      const me = await page.evaluate(async () => (await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${localStorage.getItem('mice.token')}` } })).json());
      expect(me.user.email === SSO_EMAIL, `signed in as ${SSO_EMAIL} (${me.user?.email})`);
      await shot(page, 'sso-home');
    } finally {
      server.close();
    }
  });
});

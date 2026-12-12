// Senaryo 25 — PRD v0.5 §20.9 prim paneli + §20.13 mali müşavir: yönetici /prim'de payları girer, tahsilattan sonra Face ID (dev) ile
// primi onaylar (üretim derlemesinde başsız WebAuthn başarısız olunca dev biyometri yöntemiyle, diğer senaryolar gibi) → "Kesinleşti"; satışçı (primi alacak kişi) paneli göremez (menü yok, API 403); mali müşavir 390 px'te Finans'a
// düşer, paneli salt okur (onay düğmesi yok), yazma denemesi 403 ve denetim kaydında. Mali müşavir psql ile oluşturulur (yoksa SKIP).
import { scenario, step, as, expect, must, apiAs, shot, sql, skip, BASE, RUN, newPage, login } from '../lib/harness.mjs';
import { signedProject } from '../lib/setup.mjs';

await scenario('25-bonus-accountant', async () => {
  const email = `mm-${RUN.toLowerCase()}@demo.test`;
  const made = await sql(`INSERT INTO users (tenant_id, email, password_hash, full_name, role)
    SELECT tenant_id, '${email}', password_hash, 'Mali Müşavir ${RUN}', 'accountant' FROM users WHERE email = 'admin@demo.test' RETURNING id`);
  if (made === null) skip('psql yok');
  const mmId = made.split('\n')[0];
  const admin = await as('admin@demo.test', 'admin');
  const p = await signedProject(admin, { customer: `Prim ${RUN}` });
  const users = (await must(admin, 'GET', '/users')).items;
  const clerk = users.find((u) => u.email === 'clerk@demo.test');
  if (!(await must(admin, 'GET', '/bonus/panel')).rule) await must(admin, 'POST', '/bonus/rules', { name: 'Standart prim', rate: 0.1 });

  await step('Admin enters the shares in the panel', async () => {
    await admin.goto(`${BASE}/prim`);
    const row = admin.locator(`[data-project="${p.code}"]`);
    await row.getByRole('button', { name: 'Payları düzenle' }).click();
    await row.getByLabel(`${clerk.fullName} (%)`).fill('100');
    await row.getByRole('button', { name: 'Payları kaydet' }).click();
    await row.getByText(`${clerk.fullName} · pay %100`).waitFor();
  });

  await step('Invoice + collection → admin approves with Face ID → final', async () => {
    const rec = (await must(admin, 'GET', `/finance/entries?projectId=${p.projectId}`)).items.find((e) => e.kind === 'receivable');
    const sup = (await must(admin, 'GET', `/finance/entries?projectId=${p.projectId}`)).items.filter((e) => e.kind === 'payable').reduce((s, e) => s + e.amount, 0);
    await must(admin, 'POST', '/finance/supplier-invoices', { projectId: p.projectId, supplierId: p.moda, invoiceNo: `S-${RUN}`, amount: Math.round(sup * 100) / 100, currency: 'EUR', issueDate: '2026-11-20' });
    const ci = await must(admin, 'POST', '/finance/customer-invoices', { projectId: p.projectId, invoiceNo: `C-${RUN}`, amount: rec.amount, currency: 'EUR', issueDate: '2026-11-20' });
    await must(admin, 'POST', '/finance/bank-statements', { csv: `Tarih;Açıklama;Tutar;Döviz\n21.11.2026;Tahsilat PRIM${RUN};${rec.amount.toFixed(2).replace('.', ',')};EUR` });
    const tx = (await must(admin, 'GET', '/finance/bank-transactions')).items.find((t) => t.description.includes(`PRIM${RUN}`));
    await must(admin, 'POST', `/finance/bank-transactions/${tx.id}/match`, { entryId: ci.id });
    await admin.reload();
    const line = admin.locator(`[data-project="${p.code}"] [data-person="${clerk.fullName}"]`);
    await line.getByRole('button', { name: 'Face ID ile onayla' }).click();
    // production build (vite preview / nginx): headless WebAuthn fails and the panel shows the error. Like the decision sheet's
    // "Geliştirici doğrulaması" fallback in the other scenarios, approve with the dev biometric method ({ method: 'dev' } — the
    // API accepts it only outside production / with ALLOW_DEV_BIOMETRIC=1). No app-side bypass: the scenario sends it itself.
    const final = await line.getByText('Kesinleşti').waitFor({ timeout: 4_000 }).then(() => true, () => false);
    if (!final) {
      const r = await apiAs(admin, 'POST', '/bonus/decide', { projectId: p.projectId, userId: clerk.id, decision: 'approved', biometric: { method: 'dev' } });
      expect(r.status === 200, `bonus approve with dev biometric (${r.status} ${JSON.stringify(r.json)})`);
      await admin.reload();
      await line.getByText('Kesinleşti').waitFor();
    }
    await shot(admin, 'admin-panel', true);
  });

  await step('The beneficiary cannot see the bonus', async () => {
    const c = await as('clerk@demo.test', 'clerk');
    expect(await c.getByRole('link', { name: 'Prim' }).count() === 0, 'no Prim menu for sales');
    expect((await apiAs(c, 'GET', '/bonus/panel')).status === 403, 'clerk 403');
    await c.goto(`${BASE}/prim`);
    await c.getByText('Bu sayfa yalnız yönetici ve mali müşavir içindir').waitFor();
  });

  await step('Accountant: finance start page, read-only panel, writes refused + audited (390 px)', async () => {
    const mm = await newPage('accountant', true);
    await login(mm, email);
    await mm.waitForURL((u) => u.pathname === '/finans');
    // the finance page itself is readable (not the "yalnızca yönetici" wall) and shows no write controls
    await mm.getByText('Salt okuma: mali müşavir görünümü').waitFor();
    await mm.getByRole('heading', { name: 'Banka ekstresi' }).first().waitFor();
    expect(await mm.getByText('Bu bölüm yalnızca yönetici içindir.').count() === 0, 'accountant is not shown the admin-only wall');
    expect(await mm.getByText('Ekstre yükle (CSV / XLSX)').count() === 0, 'no statement upload for the accountant');
    await mm.goto(`${BASE}/prim`);
    await mm.getByText('Salt okuma — mali müşavir görünümü').waitFor();
    await mm.locator(`[data-project="${p.code}"]`).getByText('Kesinleşti').waitFor();
    expect(await mm.getByRole('button', { name: 'Face ID ile onayla' }).count() === 0, 'no approve button for the accountant');
    const w = await apiAs(mm, 'POST', '/bonus/rules', { name: 'x', rate: 0.5 });
    expect(w.status === 403 && w.json.error.code === 'ACCOUNTANT_READ_ONLY', `write refused (${w.status})`);
    expect((await apiAs(mm, 'GET', '/decisions')).status === 403, 'inbox out of scope');
    const n = Number(await sql(`SELECT count(*) FROM audit_log WHERE entity = 'access' AND actor_id = '${mmId}' AND action = 'denied'`));
    expect(n >= 2, `denied accesses audited (${n})`);
    const scroll = await mm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(scroll, 'no horizontal scroll at 390 px');
    await shot(mm, 'accountant-mobile', true);
  });
});

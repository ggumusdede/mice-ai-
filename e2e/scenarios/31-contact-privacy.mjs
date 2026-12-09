// Senaryo 31 — v0.6 K-1 iş kişisi iletişim verisinin gizliliği (docs/12 K-1, 09.12.2026):
// çalışan (ops) müşteri listesinde e-posta / telefonu maskeli görür, kopyalama düğmesi yok → tek kayıt "Göster" (kayıt altına
// alınır, günlük sınır) → liste dışa aktarımı 403 → yönetici Kullanıcılar ekranından süreli "toplu veri erişimi" verir → ops
// Kişiler ekranından XLSX indirir → yönetici geri alır → yeniden 403 → yönetici erişim kaydında Göster / Dışa aktarım /
// verildi / geri alındı satırlarını görür; Kurallar ekranında "Kişi verisi gizliliği" grubu.
import { scenario, step, as, expect, must, apiAs, shot, download, toast, allowHttp, BASE } from '../lib/harness.mjs';

await scenario('31-contact-privacy', async () => {
  const admin = await as('admin@demo.test', 'admin');
  const ops = await as('ops@demo.test', 'ops');
  const opsUser = (await must(admin, 'GET', '/users')).items.find((u) => u.email === 'ops@demo.test');
  expect(opsUser, 'ops user listed');
  let target = null;
  let clearEmail = null;

  await step('ops: customers list is masked (no clear e-mail, no export, no copy button)', async () => {
    const mine = (await must(ops, 'GET', '/customers')).items;
    target = mine.find((c) => c.piiMasked && c.contacts.some((x) => x.email));
    expect(target, 'a masked customer with a contact e-mail');
    const full = (await must(admin, 'GET', '/customers')).items.find((c) => c.id === target.id);
    clearEmail = full.contacts.find((x) => x.email)?.email;
    expect(clearEmail && !clearEmail.includes('***'), 'admin sees the clear e-mail');
    await ops.goto(`${BASE}/yonetim/musteriler`);
    const row = ops.locator('tr', { hasText: target.name }).first();
    await row.getByText('Maskeli').waitFor();
    const text = await ops.locator('main').innerText();
    expect(!text.includes(clearEmail), 'clear e-mail not on the page');
    expect(text.includes('***@'), 'masked e-mail on the page');
    expect(await ops.getByRole('button', { name: /Dışa aktar/ }).count() === 0, 'no export button for ops');
    expect(await ops.getByRole('button', { name: /Kopyala/i }).count() === 0, 'no copy button');
    await ops.getByText('Tarayıcı kopyalamayı gerçekten engelleyemez').first().waitFor();
    await shot(ops, 'masked');
  });

  await step('ops: "Göster" reveals one record (audited)', async () => {
    const row = ops.locator('tr', { hasText: target.name }).first();
    const done = ops.waitForResponse((r) => r.url().includes('/privacy/reveal'));
    await row.getByRole('button', { name: `${target.name} iletişim bilgisini göster` }).click();
    expect((await done).status() === 200, 'reveal 200');
    await row.getByTestId('pii-revealed').getByText(clearEmail).first().waitFor();
    await row.getByText(/Bugün kalan gösterim: \d+/).waitFor();
    const log = (await must(admin, 'GET', '/privacy/access-log')).items;
    expect(log.some((l) => l.userId === opsUser.id && l.action === 'reveal' && l.recordId === target.id), 'reveal logged');
    await shot(ops, 'revealed');
  });

  await step('ops: list export refused without a grant', async () => {
    const off = allowHttp(/\/api\/(contacts|customers|suppliers)\/export/, 403, 'GET');
    for (const p of ['/contacts/export', '/customers/export', '/suppliers/export']) {
      const r = await apiAs(ops, 'GET', p);
      expect(r.status === 403 && r.json?.error?.code === 'BULK_ACCESS_REQUIRED', `${p} → ${r.status}`);
    }
    off();
  });

  await step('admin grants time-limited "toplu veri erişimi" → ops downloads the contacts list', async () => {
    await admin.goto(`${BASE}/yonetim/kullanicilar`);
    const row = admin.locator('tr', { hasText: 'ops@demo.test' }).first();
    await row.getByRole('button', { name: 'Ver', exact: true }).click();
    await toast(admin, 'Toplu veri erişimi güncellendi');
    await row.getByText(/Açık: .* tarihine kadar/).waitFor();
    await shot(admin, 'granted');
    await ops.goto(`${BASE}/yonetim/kisiler`);
    await ops.getByText('Kişiler (firma ve tesis yetkilileri)').waitFor();
    const file = await download(ops, () => ops.getByRole('button', { name: 'Dışa aktar (XLSX)' }).click());
    expect(file.name === 'contacts.xlsx' && file.bytes.length > 1000, `export file ${file.name} (${file.bytes.length} B)`);
    const st = await must(ops, 'GET', '/privacy/me');
    expect(st.canExport === true && !!st.bulkDataAccessUntil, 'grant active');
  });

  await step('admin revokes → export refused again; access log shows everything', async () => {
    const row = admin.locator('tr', { hasText: 'ops@demo.test' }).first();
    await row.getByRole('button', { name: 'Geri al' }).click();
    await toast(admin, 'Toplu veri erişimi güncellendi');
    const off = allowHttp(/\/api\/contacts\/export/, 403, 'GET');
    expect((await apiAs(ops, 'GET', '/contacts/export')).status === 403, 'export refused after revoke');
    off();
    await admin.goto(`${BASE}/yonetim/kisiler`);
    const log = admin.locator('.card', { hasText: 'Kişi verisi erişim kaydı' });
    for (const a of ['Göster', 'Dışa aktarım', 'Toplu erişim verildi', 'Toplu erişim geri alındı']) await log.getByRole('cell', { name: a, exact: true }).first().waitFor();
    await shot(admin, 'access-log', true);
  });

  await step('rules: privacy group with the daily reveal limit and the max grant length', async () => {
    await admin.goto(`${BASE}/yonetim/kurallar`);
    await admin.getByText('Kişi verisi gizliliği').waitFor();
    expect(await admin.getByLabel('Günlük “Göster” sınırı (kullanıcı başına)').inputValue() !== '', 'reveal limit field');
    expect(await admin.getByLabel('Toplu veri erişimi en uzun süre (gün)').inputValue() !== '', 'max days field');
  });
});

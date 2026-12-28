// Senaryo 32 — v0.6 kayıt birleştirme (docs/14 §15a ek, docs/12 [Ürün kararı]): veritabanında ZATEN olan iki kaydı birleştirme.
// Yönetici Tedarikçiler ekranında "Olası mükerrerler" kartında ikiliyi görür → Karşılaştır → IBAN (hassas alan) seçilmeden
// "Birleştir…" kapalı → IBAN seçilir → onay → birleştirilen kayıt listeden kalkar ("birleştirilmiş kayıtları göster" ile
// görünür) → hiçbir bağlantı taşınmadığı için "Son birleştirmeler"den geri alınır. Müşterilerde "açık projeleri de taşı" ile açık
// proje kalan müşteriye geçer (geri alma sunulmaz), birleştirilen müşterinin kartında "… kaydına birleştirildi" + kalan kaydı aç.
// Kişilerde aynı firmadaki aynı isimli iki kişi birleştirilir. Yönetici olmayan kullanıcı kartı görmez, API 403 ADMIN_ONLY.
import { scenario, step, as, expect, must, apiAs, shot, toast, allowHttp, sql, RUN, BASE } from '../lib/harness.mjs';

const REQUEST = "Merhaba, 12-14 Mart 2027 tarihlerinde Kadıköy'de 80 kişilik toplantı için teklif rica ediyoruz. 30 SGL 25 DBL oda, tiyatro düzeni salon.";
const IBAN = 'TR330006100519786457841326';

await scenario('32-record-merge', async () => {
  const admin = await as('admin@demo.test', 'admin');
  const ops = await as('ops@demo.test', 'ops');
  const supA = `Çınar Otel ${RUN}`;
  const supB = `ÇINAR HOTEL ${RUN}`;
  let supAId;
  let supBId;

  await step('setup: two records of the same supplier already in the database', async () => {
    supAId = (await must(admin, 'POST', '/suppliers', { name: supA, city: 'İstanbul', kinds: ['accommodation'], email: `rez-${RUN.toLowerCase()}@cinar.example.com` })).id;
    supBId = (await must(admin, 'POST', '/suppliers', { name: supB, city: 'İstanbul', district: 'Beşiktaş', kinds: ['accommodation', 'hall'], iban: IBAN })).id;
  });

  await step('non-admin: no "Olası mükerrerler" card, API 403 ADMIN_ONLY', async () => {
    const off = allowHttp(/\/api\/merge\//, 403, 'GET');
    const r = await apiAs(ops, 'GET', '/merge/supplier/suggestions');
    expect(r.status === 403 && r.json?.error?.code === 'ADMIN_ONLY', `ops suggestions → ${r.status}`);
    off();
    await ops.goto(`${BASE}/yonetim/tedarikciler`);
    await ops.locator('table').first().waitFor();
    expect(await ops.getByText('Olası mükerrerler').count() === 0, 'card hidden for ops');
  });

  await step('admin: pair listed with reasons → compare sheet; IBAN must be chosen explicitly', async () => {
    await admin.goto(`${BASE}/yonetim/tedarikciler`);
    const card = admin.getByTestId('duplicates-supplier');
    const pair = card.getByTestId('merge-pair').filter({ hasText: supA }).filter({ hasText: supB });
    await pair.waitFor();
    await pair.getByText('aynı isim ve şehir').waitFor();
    await shot(admin, 'suggestions');
    await pair.getByRole('button', { name: 'Karşılaştır' }).click();
    const sheet = admin.getByRole('dialog');
    await sheet.getByTestId('merge-sheet').waitFor();
    await sheet.getByText('Hangi kayıt kalsın?').waitFor();
    await sheet.getByText('1 hassas alan için seçim yapın.').waitFor();
    expect(await sheet.getByRole('button', { name: /^Birleştir/ }).isDisabled(), 'merge disabled until the IBAN is chosen');
    // district is empty on the survivor → filled from the other record by default
    expect(await sheet.getByTestId('merge-field-district').locator('input[type=radio]').nth(1).isChecked(), 'district defaults to the filled value');
    await sheet.getByRole('radio', { name: `IBAN: ${IBAN}` }).check();
    await shot(admin, 'compare');
    await sheet.getByRole('button', { name: /^Birleştir/ }).click();
    await sheet.getByText('Emin misiniz?').waitFor();
    await sheet.getByText(`“${supB}” kaydı “${supA}” kaydına birleştirilecek.`, { exact: false }).waitFor();
    await shot(admin, 'confirm');
    await sheet.getByRole('button', { name: 'Evet, birleştir' }).click();
    await toast(admin, 'Kayıtlar birleştirildi');
    await sheet.waitFor({ state: 'detached' });
  });

  await step('merged supplier leaves the list; "birleştirilmiş kayıtları göster" shows it with the survivor; survivor got the IBAN', async () => {
    const s = await must(admin, 'GET', `/suppliers/${supAId}`);
    expect(s.iban === IBAN && s.district === 'Beşiktaş', `survivor IBAN/district ${s.iban} ${s.district}`);
    const list = await admin.locator('main table').first();
    await list.getByText(supA, { exact: true }).waitFor();
    expect(await list.getByText(supB, { exact: true }).count() === 0, 'merged supplier hidden');
    await admin.getByLabel('Birleştirilmiş kayıtları göster').check();
    const row = admin.locator('tr', { hasText: supB }).first();
    await row.getByText(`Birleştirildi → ${supA}`).waitFor();
    await shot(admin, 'merged-visible');
    await admin.getByLabel('Birleştirilmiş kayıtları göster').uncheck();
  });

  await step('undo (nothing was repointed) from "Son birleştirmeler"', async () => {
    const card = admin.getByTestId('duplicates-supplier');
    await card.getByText('Son birleştirmeler').click();
    const h = card.getByTestId('merge-history-row').filter({ hasText: supB }).first();
    await h.getByRole('button', { name: 'Geri al' }).click();
    await toast(admin, 'Birleştirme geri alındı');
    const back = await must(admin, 'GET', `/suppliers/${supBId}`);
    expect(!back.mergedInto, 'supplier active again');
    await admin.locator('main table').first().getByText(supB, { exact: true }).waitFor();
    await card.getByTestId('merge-history-row').filter({ hasText: supB }).first().getByText('Geri alındı.').waitFor();
  });

  await step('customers: "açık projeleri de taşı" moves the open project; undo is not offered; banner on the merged card', async () => {
    const tax = String(Date.now()).slice(-10);
    const keep = await must(admin, 'POST', '/customers', { name: `Ardıç Turizm ${RUN}`, shortCode: `ARD${RUN}`.slice(0, 12), taxNumber: tax });
    const dup = await must(admin, 'POST', '/customers', { name: `ARDIÇ ${RUN} A.Ş.`, shortCode: `ARX${RUN}`.slice(0, 12), taxNumber: tax, city: 'İzmir' });
    const project = (await must(admin, 'POST', '/intake', { channel: 'email', body: REQUEST, customerId: dup.id })).project;
    await admin.goto(`${BASE}/yonetim/musteriler`);
    const pair = admin.getByTestId('duplicates-customer').getByTestId('merge-pair').filter({ hasText: keep.name }).filter({ hasText: dup.name });
    await pair.getByText('aynı vergi no').waitFor();
    await pair.getByRole('button', { name: 'Karşılaştır' }).click();
    const sheet = admin.getByRole('dialog');
    await sheet.getByTestId('merge-sheet').waitFor();
    await sheet.getByText('1 açık proje', { exact: false }).first().waitFor();
    await sheet.getByLabel(/Açık projeleri de taşı/).check();
    await shot(admin, 'customer-compare');
    await sheet.getByRole('button', { name: /^Birleştir/ }).click();
    await sheet.getByRole('button', { name: 'Evet, birleştir' }).click();
    await toast(admin, 'geri alınamaz');
    const moved = await must(admin, 'GET', `/projects/${project.id}`);
    expect(moved.project.customerId === keep.id, `open project moved to the survivor (${moved.project.customerId})`);
    const hist = await must(admin, 'GET', `/merge/history?recordId=${dup.id}`);
    expect(hist.items[0].undoAvailable === false && hist.items[0].undoBlockedReason === 'repointed', 'no undo after repointing');
    await admin.getByLabel('Birleştirilmiş kayıtları göster').check();
    await admin.locator('tr', { hasText: dup.name }).first().getByRole('button', { name: dup.name }).click();
    await admin.getByTestId('merged-banner').getByText(`“${keep.name}” kaydına birleştirildi`, { exact: false }).waitFor();
    await shot(admin, 'customer-banner');
    await admin.getByRole('button', { name: 'Kalan kaydı aç' }).click();
    await admin.locator('.card__title, h2, h3', { hasText: keep.name }).first().waitFor();
  });

  await step('contacts: two entries of the same person at the same venue are merged', async () => {
    const supplierId = supAId;
    const name = `Elif Demir ${RUN}`;
    const ok = await sql(`INSERT INTO contacts (tenant_id, full_name, supplier_id, job_title)
      SELECT tenant_id, '${name}', id, 'Satış' FROM suppliers WHERE id = '${supplierId}';
      INSERT INTO contacts (tenant_id, full_name, supplier_id, city) SELECT tenant_id, 'Dr. ${name.toUpperCase()}', id, 'İstanbul' FROM suppliers WHERE id = '${supplierId}'`);
    if (ok === null) { console.log('   (psql not available — contacts step skipped)'); return; }
    await admin.goto(`${BASE}/yonetim/kisiler`);
    const pair = admin.getByTestId('duplicates-contact').getByTestId('merge-pair').filter({ hasText: name });
    await pair.getByText('aynı firma').first().waitFor();
    await pair.getByRole('button', { name: 'Karşılaştır' }).click();
    const sheet = admin.getByRole('dialog');
    await sheet.getByTestId('merge-sheet').waitFor();
    await sheet.getByRole('button', { name: /^Birleştir/ }).click();
    await sheet.getByRole('button', { name: 'Evet, birleştir' }).click();
    await toast(admin, 'Kayıtlar birleştirildi');
    const page = await must(admin, 'GET', `/contacts?supplierId=${supplierId}`);
    expect(page.items.filter((c) => c.fullName.toUpperCase().includes(name.toUpperCase())).length === 1, 'one active contact left');
    const all = await must(admin, 'GET', `/contacts?supplierId=${supplierId}&includeMerged=1`);
    const merged = all.items.find((c) => c.status === 'merged');
    expect(merged && merged.mergedInto, 'merged contact kept with its survivor');
    await shot(admin, 'contacts');
  });
});

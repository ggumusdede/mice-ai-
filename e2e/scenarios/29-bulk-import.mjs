// Senaryo 29 — v0.6 kuruluş veri yükü (PRD v0.5 §23 Q15, docs/14 §15a): yönetici Kişiler şablonunu indirir → yeni aktarım →
// tedarikçi dosyası (aynı tesis iki kez + benzer adlı bir tesis) ve 1.500 satırlık kişi dosyası (30 hatalı, 30 dosya içi
// mükerrer) yükler → "Aktarırsanız ne olur?" ön izlemesi sayıları gösterir → mükerrer paneli: "Kesin eşleşmelerin hepsini
// birleştir" + olası eşleşmeye "Ayrı tut" (insan kararı; sessiz birleştirme yok) → hatalı satırlar Excel olarak indirilir →
// toplu onay → aktar → işlendi özeti (yeni / birleştirildi), birleştirilen satırlar yeni kayıt açmaz.
import { scenario, step, as, expect, must, shot, download, toast, BASE, RUN } from '../lib/harness.mjs';

const run = RUN.toLowerCase();
const N = 1500;
const phone = `0216 ${String(100 + (parseInt(RUN, 36) % 800))} ${String(10 + (parseInt(RUN, 36) % 89))} ${String(10 + (parseInt(RUN, 36) % 83))}`;
const suppliersCsv = [
  'Tedarikçi adı;Şehir;Hizmet türleri;Telefon',
  `Yalı Konak ${RUN};İstanbul;konaklama, salon;${phone}`,
  `YALI KONAK ${RUN} HOTEL A.Ş.;istanbul;konaklama;`, // aynı tesis (ad + şehir) → kesin eşleşme
  `Yalı Konakk ${RUN};İstanbul;konaklama;${phone}`, // benzer ad + aynı telefon → olası eşleşme
].join('\n');
const contactRow = (i) => {
  const k = i % 50;
  const email = k === 30 ? `kisi${i - 5}-${run}@firma.example.com` : `kisi${i}-${run}@firma.example.com`;
  const org = i === 0 ? `Yalı Konak ${RUN}` : '';
  return [k === 10 ? '' : `Kişi ${RUN} ${i}`, 'Satış', org, org ? 'tedarikçi' : '', email, '', `0532 ${String(1000000 + i).slice(-7)}`, 'eski CRM', ''].join(';');
};
const contactsCsv = ['Ad soyad;Görev;Firma / tesis;Firma türü;E-posta;Telefon;Cep telefonu;Kaynak;Hukuki dayanak',
  ...Array.from({ length: N }, (_, i) => contactRow(i))].join('\n');
const LABEL = `Kuruluş yükü ${RUN}`;

await scenario('29-bulk-import', async () => {
  const admin = await as('admin@demo.test', 'admin');
  let batchId = null;
  const head = async () => (await must(admin, 'GET', `/import/batches/${batchId}?rows=none`)).batch.summary;

  await step('Kişiler template (Turkish headers) + new batch', async () => {
    await admin.goto(`${BASE}/yonetim/veri-aktarimi`);
    await admin.getByText('Kuruluş yükü: tedarikçi / tesis, firma, kişi').waitFor();
    const row = admin.locator('tr', { hasText: 'Kişiler' }).first();
    const tpl = await download(admin, () => row.getByRole('button', { name: 'CSV' }).click());
    expect(tpl.name === 'sablon-contacts.csv', `template name (${tpl.name})`);
    expect(tpl.bytes.toString('utf8').includes('Ad soyad;Görev;Firma / tesis'), 'Turkish headers');
    await admin.getByLabel('Yeni aktarım adı').fill(LABEL);
    await admin.getByRole('button', { name: 'Yeni aktarım' }).click();
    await admin.getByText(`Aktarım: ${LABEL}`).waitFor();
    batchId = (await must(admin, 'GET', '/import/batches')).items.find((b) => b.label === LABEL)?.id;
    expect(batchId, 'batch listed');
  });

  await step('Upload suppliers + 1.500 contacts → dry-run preview counts', async () => {
    for (const [entity, label, name, csv] of [['suppliers', 'Tedarikçiler', 'tesisler.csv', suppliersCsv], ['contacts', 'Kişiler', 'kisiler.csv', contactsCsv]]) {
      await admin.getByLabel('Dosya türü').selectOption(entity);
      const done = admin.waitForResponse((r) => r.url().includes('/files') && r.request().method() === 'POST', { timeout: 60_000 });
      await admin.getByLabel('Dosya yükle').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
      const res = await done;
      expect(res.status() === 200, `${entity} upload → ${res.status()}`);
      await toast(admin, `${label} yüklendi ve doğrulandı`, 30_000);
    }
    const s = await head();
    // suppliers: 1 new + 2 proposals; contacts: 1.440 new, 30 in-file duplicates, 30 errors
    expect(s.preview.new === 1 + 1440, `new ${s.preview.new}`);
    expect(s.preview.duplicatePending === 32, `duplicate pending ${s.preview.duplicatePending}`);
    expect(s.preview.error === 30, `errors ${s.preview.error}`);
    const pv = admin.getByLabel('Aktarırsanız ne olur? (ön izleme)');
    await pv.getByText('Yeni kayıt 1.441').waitFor();
    await pv.getByText('Mükerrer kararı bekliyor 32').waitFor();
    await pv.getByText('Hatalı (aktarılmaz) 30').waitFor();
    // the commit button stays disabled while duplicate proposals are open
    expect(await admin.getByRole('button', { name: /Onaylı satırları aktar/ }).isDisabled(), 'commit disabled');
    await admin.getByText('32 satırda mükerrer kararı bekliyor').first().waitFor();
    await shot(admin, 'preview', true);
  });

  await step('Duplicate panel: merge every exact match (one click), keep the similar-named venue separate', async () => {
    const panel = admin.locator('.import-dups');
    await panel.getByText('Olası mükerrer kayıtlar — 32 karar bekliyor').waitFor();
    await panel.locator('.import-dup', { hasText: `YALI KONAK ${RUN} HOTEL` }).getByText('aynı ad ve şehir').waitFor();
    await shot(admin, 'duplicates');
    await panel.getByRole('button', { name: /Kesin eşleşmelerin hepsini birleştir/ }).click();
    await toast(admin, 'Kesin eşleşmeler birleştirilecek olarak işaretlendi');
    const probable = panel.locator('.import-dup', { hasText: `Yalı Konakk ${RUN}` });
    await probable.getByText('Olası eşleşme').first().waitFor();
    await probable.getByRole('button', { name: 'Ayrı tut' }).click();
    await toast(admin, 'Karar kaydedildi');
    await panel.waitFor({ state: 'detached' });
    const s = await head();
    expect(s.preview.duplicatePending === 0 && s.preview.merge === 31, `after decisions: merge ${s.preview.merge}, pending ${s.preview.duplicatePending}`);
  });

  await step('Error rows download as Excel; the table pages through 1.503 rows, errors first', async () => {
    const f = await download(admin, () => admin.getByRole('button', { name: 'Hatalı satırları indir (Excel)' }).click());
    expect(/^hatali-satirlar.*\.xlsx$/.test(f.name) && f.bytes.length > 1000, `error file (${f.name}, ${f.bytes.length} B)`);
    const table = admin.getByRole('table', { name: 'Doğrulama tablosu' });
    await table.locator('.import-group', { hasText: 'Hata · 30' }).waitFor();
    await admin.getByText('1–100 / 1.503 satır').waitFor();
  });

  await step('Bulk approve + commit → merged rows create nothing new', async () => {
    await admin.getByRole('button', { name: 'Hatasızları onayla' }).click();
    await admin.waitForResponse((r) => r.url().includes('/review'));
    await admin.getByRole('button', { name: 'Uyarılıları onayla' }).click();
    await admin.waitForResponse((r) => r.url().includes('/review'));
    await admin.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('Onaylı satırları aktar'));
      return b && !b.disabled;
    });
    await admin.getByRole('button', { name: /Onaylı satırları aktar/ }).click();
    await admin.getByText('Aktarım işlendi').waitFor({ timeout: 60_000 });
    await admin.getByText('Kişiler: 1.440 yeni, 30 birleştirildi').waitFor();
    await shot(admin, 'committed', true);
    const d = await must(admin, 'GET', `/import/batches/${batchId}?rows=none`);
    expect(d.batch.status === 'committed', 'batch committed');
    const cs = d.batch.summary.committed.suppliers ?? {};
    expect(cs.created === 2 && cs.linked === 0 && cs.merged === 1,`suppliers ${JSON.stringify(d.batch.summary.committed.suppliers)}`);
    const sup = (await must(admin, 'GET', '/suppliers')).items.filter((s) => s.name.includes(RUN));
    expect(sup.length === 2, `two venues (one merged away): ${sup.map((s) => s.name).join(', ')}`);
    const merged = await must(admin, 'GET', `/import/batches/${batchId}/rows?entity=contacts&limit=500&offset=0&q=kisi25-${run}`);
    expect(merged.items.some((r) => r.committedAction === 'merged'), 'the duplicate contact row was merged into its primary');
  });
});

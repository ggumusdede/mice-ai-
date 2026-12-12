// v0.5-C §20.11 yurt dışı tedarikçi: ülke + banka bilgisi. IBAN kullanan ülkelerde (TR, AB, İngiltere, Körfez …) yalnız IBAN;
// diğerlerinde (ABD, Çin, Japonya …) SWIFT/BIC + hesap no + banka adı / adresi + alıcı. Ödeme talebi bu bilgiler tamamken açılır.
// Sade: tek kaydet düğmesi, ileri alanlar katlanmış, 390 px'te tek sütun.
import { getLang } from '../i18n';
import { L } from '../i18n';
import { useState } from 'react';
import type { Supplier, SupplierBanking } from '@mice/shared';
import { bankingSchemeFor } from '@mice/domain';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { v05cApi } from '../api/v05cClient';
import { Button, Callout, Card, InlineError, Loading, Pill, TextInput } from './ui';
import { useToast } from './Toast';

/** ISO-2 → plain Turkish name for the common outbound countries (others: the code itself). */
const COUNTRIES_TR: [string, string][] = [
  ['TR', 'Türkiye'], ['DE', 'Almanya'], ['AT', 'Avusturya'], ['NL', 'Hollanda'], ['FR', 'Fransa'], ['ES', 'İspanya'], ['IT', 'İtalya'],
  ['GR', 'Yunanistan'], ['PT', 'Portekiz'], ['GB', 'İngiltere'], ['CH', 'İsviçre'], ['CZ', 'Çekya'], ['HU', 'Macaristan'], ['AZ', 'Azerbaycan'],
  ['GE', 'Gürcistan'], ['AE', 'BAE (Dubai)'], ['QA', 'Katar'], ['SA', 'Suudi Arabistan'], ['EG', 'Mısır'], ['MA', 'Fas'], ['US', 'ABD'],
  ['CA', 'Kanada'], ['JP', 'Japonya'], ['CN', 'Çin'], ['TH', 'Tayland'], ['SG', 'Singapur'], ['ZA', 'Güney Afrika'],
];

/** English names come from the browser's region names; Turkish keeps the short names above (e2e / user habit). */
const countries = (): [string, string][] => {
  if (getLang() !== 'en') return COUNTRIES_TR;
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    return COUNTRIES_TR.map(([c]) => [c, dn.of(c) ?? c] as [string, string]);
  } catch { return COUNTRIES_TR; }
};

type Form = { country: string; foreignTaxId: string; iban: string; swiftBic: string; accountNumber: string; bankName: string; bankAddress: string; beneficiaryName: string };
const toForm = (b: SupplierBanking, foreignTaxId: string | null | undefined): Form => ({
  country: b.country, foreignTaxId: foreignTaxId ?? '', iban: b.iban ?? '', swiftBic: b.swiftBic ?? '', accountNumber: b.accountNumber ?? '',
  bankName: b.bankName ?? '', bankAddress: b.bankAddress ?? '', beneficiaryName: b.beneficiaryName ?? '',
});

export function SupplierBankingCard({ supplier, onSaved }: { supplier: Supplier; onSaved?: () => void }) {
  const toast = useToast();
  const res = useApi(() => v05cApi.banking(supplier.id), [supplier.id]);
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (res.loading && !res.data) return <Card title={L('Ülke ve banka bilgisi', 'Country and bank details')}><Loading /></Card>;
  if (!res.data) return null;
  const b = res.data;
  const form = f ?? toForm(b, supplier.foreignTaxId);
  const set = (k: keyof Form, v: string) => setF({ ...form, [k]: v });
  // the scheme follows the chosen country (same IBAN registry as the server: TR / EU / UK / Gulf → IBAN; US, JP, CN … → SWIFT)
  const swift = bankingSchemeFor(form.country) === 'swift';
  const foreign = form.country !== 'TR';
  const known = countries().some(([c]) => c === form.country);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const n = await v05cApi.setBanking(supplier.id, {
        country: form.country, foreignTaxId: foreign ? form.foreignTaxId.trim() || null : null, iban: form.iban.trim() || null,
        swiftBic: form.swiftBic.trim() || null, accountNumber: form.accountNumber.trim() || null, bankName: form.bankName.trim() || null,
        bankAddress: form.bankAddress.trim() || null, beneficiaryName: form.beneficiaryName.trim() || null,
      });
      res.setData(n);
      setF(null);
      toast(L('Banka bilgisi kaydedildi', 'Bank details saved'));
      onSaved?.();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={L('Ülke ve banka bilgisi', 'Country and bank details')} actions={b.paymentReady ? <Pill tone="success" icon="check">{L('Ödemeye hazır', 'Ready for payment')}</Pill> : <Pill tone="warning">{L('Eksik', 'Incomplete')}</Pill>}>
      <div className="stack stack--sm" data-testid="supplier-banking">
        {!b.paymentReady ? (
          <Callout tone="warning" icon="alert">{L('Ödeme talebi için eksik: ', 'Missing for a payment request: ')}{b.missing.join(', ')}</Callout>
        ) : null}
        {b.warnings.length ? <p className="muted small">{b.warnings.join(' · ')}</p> : null}
        <label className="field">
          <span className="field__label">{L('Tedarikçinin ülkesi', 'Supplier’s country')}</span>
          <select className="input select" aria-label={L('Tedarikçinin ülkesi', 'Supplier’s country')} value={known ? form.country : ''} onChange={(e) => set('country', e.target.value)}>
            {!known ? <option value="">{form.country}</option> : null}
            {countries().map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select>
        </label>
        {swift ? (
          <>
            <p className="muted small">{L('Bu ülkede IBAN yok: yurt dışı havale için SWIFT/BIC ve hesap bilgisi gerekir.', 'This country has no IBAN: an international transfer needs SWIFT/BIC and account details.')}</p>
            <TextInput label="SWIFT / BIC" value={form.swiftBic} placeholder={L('ör. CHASUS33', 'e.g. CHASUS33')} onChange={(e) => set('swiftBic', e.target.value.toUpperCase())} />
            <TextInput label={L('Hesap numarası', 'Account number')} value={form.accountNumber} onChange={(e) => set('accountNumber', e.target.value)} />
            <TextInput label={L('Banka adı', 'Bank name')} value={form.bankName} onChange={(e) => set('bankName', e.target.value)} />
            <TextInput label={L('Banka adresi', 'Bank address')} value={form.bankAddress} onChange={(e) => set('bankAddress', e.target.value)} />
            <TextInput label={L('Alıcı (hesap sahibi)', 'Beneficiary (account holder)')} value={form.beneficiaryName} onChange={(e) => set('beneficiaryName', e.target.value)} />
          </>
        ) : (
          <TextInput label="IBAN" hint={foreign ? L('Ülkenin IBAN uzunluğu ve kontrol hanesi denetlenir.', 'The country’s IBAN length and check digits are validated.') : L('TR ile başlayan 26 karakter.', '26 characters starting with TR.')} value={form.iban} onChange={(e) => set('iban', e.target.value)} />
        )}
        {foreign ? (
          <details className="more">
            <summary>{L('Diğer bilgiler (yabancı vergi no', 'More details (foreign tax no.')}{swift ? '' : L(', SWIFT, alıcı', ', SWIFT, beneficiary')})</summary>
            <div className="stack stack--sm">
              <TextInput label={L('Yabancı vergi numarası', 'Foreign tax number')} value={form.foreignTaxId} onChange={(e) => set('foreignTaxId', e.target.value)} />
              {!swift ? (
                <>
                  <TextInput label={L('SWIFT / BIC (önerilir)', 'SWIFT / BIC (recommended)')} value={form.swiftBic} onChange={(e) => set('swiftBic', e.target.value.toUpperCase())} />
                  <TextInput label={L('Alıcı (hesap sahibi)', 'Beneficiary (account holder)')} value={form.beneficiaryName} onChange={(e) => set('beneficiaryName', e.target.value)} />
                </>
              ) : (
                <TextInput label={L('IBAN (varsa)', 'IBAN (if available)')} value={form.iban} onChange={(e) => set('iban', e.target.value)} />
              )}
            </div>
          </details>
        ) : null}
        <InlineError message={err} />
        <div className="row-end"><Button busy={busy} disabled={!f} onClick={() => void save()}>{L('Banka bilgisini kaydet', 'Save bank details')}</Button></div>
      </div>
    </Card>
  );
}

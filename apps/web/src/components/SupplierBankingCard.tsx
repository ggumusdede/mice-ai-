// v0.5-C §20.11 yurt dışı tedarikçi: ülke + banka bilgisi. IBAN kullanan ülkelerde (TR, AB, İngiltere, Körfez …) yalnız IBAN;
// diğerlerinde (ABD, Çin, Japonya …) SWIFT/BIC + hesap no + banka adı / adresi + alıcı. Ödeme talebi bu bilgiler tamamken açılır.
// Sade: tek kaydet düğmesi, ileri alanlar katlanmış, 390 px'te tek sütun.
import { useState } from 'react';
import type { Supplier, SupplierBanking } from '@mice/shared';
import { bankingSchemeFor } from '@mice/domain';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { v05cApi } from '../api/v05cClient';
import { Button, Callout, Card, InlineError, Loading, Pill, TextInput } from './ui';
import { useToast } from './Toast';

/** ISO-2 → plain Turkish name for the common outbound countries (others: the code itself). */
const COUNTRIES: [string, string][] = [
  ['TR', 'Türkiye'], ['DE', 'Almanya'], ['AT', 'Avusturya'], ['NL', 'Hollanda'], ['FR', 'Fransa'], ['ES', 'İspanya'], ['IT', 'İtalya'],
  ['GR', 'Yunanistan'], ['PT', 'Portekiz'], ['GB', 'İngiltere'], ['CH', 'İsviçre'], ['CZ', 'Çekya'], ['HU', 'Macaristan'], ['AZ', 'Azerbaycan'],
  ['GE', 'Gürcistan'], ['AE', 'BAE (Dubai)'], ['QA', 'Katar'], ['SA', 'Suudi Arabistan'], ['EG', 'Mısır'], ['MA', 'Fas'], ['US', 'ABD'],
  ['CA', 'Kanada'], ['JP', 'Japonya'], ['CN', 'Çin'], ['TH', 'Tayland'], ['SG', 'Singapur'], ['ZA', 'Güney Afrika'],
];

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
  if (res.loading && !res.data) return <Card title="Ülke ve banka bilgisi"><Loading /></Card>;
  if (!res.data) return null;
  const b = res.data;
  const form = f ?? toForm(b, supplier.foreignTaxId);
  const set = (k: keyof Form, v: string) => setF({ ...form, [k]: v });
  // the scheme follows the chosen country (same IBAN registry as the server: TR / EU / UK / Gulf → IBAN; US, JP, CN … → SWIFT)
  const swift = bankingSchemeFor(form.country) === 'swift';
  const foreign = form.country !== 'TR';
  const known = COUNTRIES.some(([c]) => c === form.country);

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
      toast('Banka bilgisi kaydedildi');
      onSaved?.();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Ülke ve banka bilgisi" actions={b.paymentReady ? <Pill tone="success" icon="check">Ödemeye hazır</Pill> : <Pill tone="warning">Eksik</Pill>}>
      <div className="stack stack--sm" data-testid="supplier-banking">
        {!b.paymentReady ? (
          <Callout tone="warning" icon="alert">Ödeme talebi için eksik: {b.missing.join(', ')}</Callout>
        ) : null}
        {b.warnings.length ? <p className="muted small">{b.warnings.join(' · ')}</p> : null}
        <label className="field">
          <span className="field__label">Tedarikçinin ülkesi</span>
          <select className="input select" aria-label="Tedarikçinin ülkesi" value={known ? form.country : ''} onChange={(e) => set('country', e.target.value)}>
            {!known ? <option value="">{form.country}</option> : null}
            {COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select>
        </label>
        {swift ? (
          <>
            <p className="muted small">Bu ülkede IBAN yok: yurt dışı havale için SWIFT/BIC ve hesap bilgisi gerekir.</p>
            <TextInput label="SWIFT / BIC" value={form.swiftBic} placeholder="ör. CHASUS33" onChange={(e) => set('swiftBic', e.target.value.toUpperCase())} />
            <TextInput label="Hesap numarası" value={form.accountNumber} onChange={(e) => set('accountNumber', e.target.value)} />
            <TextInput label="Banka adı" value={form.bankName} onChange={(e) => set('bankName', e.target.value)} />
            <TextInput label="Banka adresi" value={form.bankAddress} onChange={(e) => set('bankAddress', e.target.value)} />
            <TextInput label="Alıcı (hesap sahibi)" value={form.beneficiaryName} onChange={(e) => set('beneficiaryName', e.target.value)} />
          </>
        ) : (
          <TextInput label="IBAN" hint={foreign ? 'Ülkenin IBAN uzunluğu ve kontrol hanesi denetlenir.' : 'TR ile başlayan 26 karakter.'} value={form.iban} onChange={(e) => set('iban', e.target.value)} />
        )}
        {foreign ? (
          <details className="more">
            <summary>Diğer bilgiler (yabancı vergi no{swift ? '' : ', SWIFT, alıcı'})</summary>
            <div className="stack stack--sm">
              <TextInput label="Yabancı vergi numarası" value={form.foreignTaxId} onChange={(e) => set('foreignTaxId', e.target.value)} />
              {!swift ? (
                <>
                  <TextInput label="SWIFT / BIC (önerilir)" value={form.swiftBic} onChange={(e) => set('swiftBic', e.target.value.toUpperCase())} />
                  <TextInput label="Alıcı (hesap sahibi)" value={form.beneficiaryName} onChange={(e) => set('beneficiaryName', e.target.value)} />
                </>
              ) : (
                <TextInput label="IBAN (varsa)" value={form.iban} onChange={(e) => set('iban', e.target.value)} />
              )}
            </div>
          </details>
        ) : null}
        <InlineError message={err} />
        <div className="row-end"><Button busy={busy} disabled={!f} onClick={() => void save()}>Banka bilgisini kaydet</Button></div>
      </div>
    </Card>
  );
}

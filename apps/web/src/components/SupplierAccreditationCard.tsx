// PRD v0.5 §20.6 accreditation fields (missing = warning only; IBAN needed at payment request) + §20.7 yearly volume & target.
import { useEffect, useRef, useState } from 'react';
import { L } from '../i18n';
import type { Supplier } from '@mice/shared';
import { api, errorMessage } from '../api/client';
import { v05aApi } from '../api/v05aClient';
import { useApi } from '../api/hooks';
import { v5 } from '../i18n/v05a';
import { Button, Callout, Card, TextInput } from './ui';
import { useToast } from './Toast';

// v0.5-C: IBAN / SWIFT are entered in ONE place — the "Ülke ve banka bilgisi" card (SupplierBankingCard); shown read-only here
const FIELDS = ['taxOffice', 'invoiceTitle', 'invoiceAddress', 'contactPhone', 'contactEmail', 'signatoryName', 'signatoryTitle'] as const;

export function SupplierAccreditationCard({ supplier, onSaved, onClose }: { supplier: Supplier; onSaved: (s: Supplier) => void; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS.map((k) => [k, String(supplier[k] ?? '')])));
  const [taxNumber, setTaxNumber] = useState(supplier.taxNumber ?? '');
  const [busy, setBusy] = useState(false);
  const year = new Date().getFullYear();
  const vol = useApi(() => v05aApi.supplierVolume(supplier.id, year), [supplier.id]);
  const [target, setTarget] = useState('');
  // the card opens below a long supplier list: bring it into view (phones would not notice it opened)
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }, [supplier.id]);
  const missing = (supplier.accreditationWarnings ?? []).map((w) => w.replace(/^Eksik:\s*/, ''));
  return (
    <div ref={ref} className="scroll-target">
    <Card title={`${supplier.name} — ${v5.supplier.accreditation}`} actions={<Button size="sm" variant="ghost" onClick={onClose}>{L('Kapat', 'Close')}</Button>}>
      {supplier.accreditationWarnings?.length ? (
        <Callout tone="warning" icon="alert" title={v5.supplier.warnings}><span className="small">{missing.every((m, i) => m !== supplier.accreditationWarnings![i]) ? L(`Eksik: ${missing.join(', ')}`, `Missing: ${missing.join(', ')}`) : supplier.accreditationWarnings.join(' · ')}</span></Callout>
      ) : null}
      <div className="grid-2">
        <TextInput label="VKN" value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} />
        <div className="field">
          <span className="field__label">{v5.supplier.iban}</span>
          <span className="small" data-testid="accreditation-iban">{supplier.iban || supplier.swiftBic ? <span className="mono">{supplier.iban ?? `SWIFT ${supplier.swiftBic}`}</span> : <span className="muted">{L('Girilmedi', 'Not entered')}</span>}
            <span className="muted">{L(' · aşağıdaki "Ülke ve banka bilgisi" kartından değiştirilir', ' · change it in the "Country and bank details" card below')}</span></span>
        </div>
        {FIELDS.map((k) => (
          <TextInput key={k} label={v5.supplier[k]} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} />
        ))}
      </div>
      <div className="row-end">
        <Button busy={busy} onClick={async () => {
          setBusy(true);
          try {
            const body = Object.fromEntries(FIELDS.map((k) => [k, f[k].trim() || null])) as Partial<Supplier>;
            const s = await api.suppliers.patch(supplier.id, { ...body, ...(taxNumber.trim() ? { taxNumber: taxNumber.trim() } : {}) });
            toast(L('Kaydedildi', 'Saved'));
            onSaved(s);
          } catch (e) {
            toast(errorMessage(e), 'danger');
          } finally {
            setBusy(false);
          }
        }}>{L('Kaydet', 'Save')}</Button>
      </div>
      <details className="more">
        <summary>{v5.supplier.volume} {year}{vol.data ? `: ${vol.data.roomNights} ${v5.supplier.roomNights}` : ''}</summary>
        {vol.data ? (
          <div className="stack stack--sm">
            <p className="small">{v5.supplier.roomNights}: {vol.data.roomNights}{vol.data.targetRoomNights ? ` / ${v5.supplier.target} ${vol.data.targetRoomNights}` : ''} · {v5.supplier.turnover}: {vol.data.turnover} {vol.data.currency}</p>
            {vol.data.argument ? <p className="small muted">{vol.data.argument}</p> : null}
            <div className="row">
              <TextInput label={`${v5.supplier.target} (${v5.supplier.roomNights})`} type="number" min={0} value={target} onChange={(e) => setTarget(e.target.value)} />
              <Button size="sm" variant="secondary" disabled={!target} onClick={async () => {
                try { vol.setData(await v05aApi.setVolumeTarget(supplier.id, { year, targetRoomNights: Number(target) })); setTarget(''); } catch (e) { toast(errorMessage(e), 'danger'); }
              }}>{v5.supplier.saveTarget}</Button>
            </div>
          </div>
        ) : null}
      </details>
    </Card>
    </div>
  );
}

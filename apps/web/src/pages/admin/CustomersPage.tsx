import { useState } from 'react';
import { CURRENCIES, LANGUAGES, type Currency, type Customer, type CustomerRules, type Language } from '@mice/shared';
import { api, errorMessage } from '../../api/client';
import { useApi } from '../../api/hooks';
import { useT, L } from '../../i18n';
import { pct } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Button, Card, Checkbox, ErrorBox, InlineError, Loading, Pill, Select, TextArea, TextInput } from '../../components/ui';
import { CustomerRelations } from '../../components/CustomerRelations';
import { v5 } from '../../i18n/v05a';
import { ComplianceRulesEditor, CustomerDocuments } from '../../components/CustomerCorporate';
import { ExportButtons, MaskedPill, RevealButton, usePrivacyStatus } from '../../components/ContactPrivacy';
import { pv } from '../../i18n/v06privacy';
import { useAuth } from '../../auth/AuthContext';
import { mergeApi } from '../../api/mergeClient';
import { DuplicatesCard, MergedBanner, MergedPill, ShowMergedToggle } from '../../components/RecordMerge';

/** §17.2 default for a new customer: signed approval or PO, no deposit. */
const DEFAULT_CUSTOMER_RULES: CustomerRules = {
  firmApproval: 'signed_or_po', depositRate: 0, omitPaymentCancellationClauses: false, specialClauses: [], preferredLanguage: 'tr', preferredCurrency: null,
};

export function CustomersPage() {
  const t = useT();
  const { isAdmin } = useAuth();
  // v0.6 kayıt birleştirme: merged customers are hidden unless "birleştirilmiş kayıtları göster"
  const [showMerged, setShowMerged] = useState(false);
  const res = useApi(() => mergeApi.customers(showMerged), [showMerged]);
  const [editing, setEditing] = useState<Customer | 'new' | null>(null);
  const privacy = usePrivacyStatus();
  const masking = !!privacy.data && !privacy.data.isAdmin;
  if (res.error && !res.data) return <ErrorBox error={res.error} onRetry={() => void res.reload()} />;
  if (!res.data) return <Loading />;
  return (
    <div className="stack stack--lg">
      <div className="row-end">
        <ShowMergedToggle value={showMerged} onChange={setShowMerged} />
        <ExportButtons list="customers" status={privacy.data} />
        <Button variant="secondary" icon="plus" onClick={() => setEditing('new')}>{t.admin.newCustomer}</Button>
      </div>
      {masking ? <p className="muted small">{pv.maskedHint} {pv.copyNote}</p> : null}
      {editing ? (
        <CustomerEditor
          key={editing === 'new' ? 'new' : editing.id}
          customer={editing === 'new' ? null : editing}
          onOpenSurvivor={(id) => setEditing(res.data?.find((x) => x.id === id) ?? null)}
          onClose={() => setEditing(null)}
          onSaved={(c) => {
            res.setData((p) => (p?.some((x) => x.id === c.id) ? p.map((x) => (x.id === c.id ? c : x)) : [c, ...(p ?? [])]));
            setEditing(null);
          }}
        />
      ) : null}
      {isAdmin ? <DuplicatesCard kind="customer" onChanged={() => void res.reload()} /> : null}
      <CustomerRelations />
      <Card title={t.admin.customers} padded={false}>
        <div className={`table-wrap ${masking ? 'pii-list' : ''}`}>
          <table className="table table--hover">
            <thead>
              <tr>
                <th scope="col">{t.common.name}</th>
                <th scope="col">{t.admin.shortCode}</th>
                <th scope="col">{pv.contacts.col.email}</th>
                <th scope="col">{t.admin.firmApproval}</th>
                <th scope="col">{t.admin.depositRate}</th>
                <th scope="col">{t.admin.perCustomerRules}</th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((c) => (
                <tr key={c.id} className="is-clickable" onClick={() => setEditing(c)}>
                  <td><button type="button" className="link-btn strong" onClick={(e) => { e.stopPropagation(); setEditing(c); }}>{c.name}</button>{c.mergedInto ? <> <MergedPill name={c.mergedIntoName} /></> : null}</td>
                  <td className="mono">{c.shortCode}</td>
                  <td className="small">
                    {[c.contacts[0]?.name, c.contacts[0]?.email ?? c.email, c.contacts[0]?.phone ?? c.phone].filter(Boolean).join(' · ') || '—'}
                    {c.piiMasked ? <> <MaskedPill /> <RevealButton kind="customer" id={c.id} name={c.name} /></> : null}
                  </td>
                  <td>{c.rules.firmApproval === 'online' ? <Pill tone="success">{t.admin.firmOnline}</Pill> : <Pill tone="warning">{t.admin.firmSigned}</Pill>}</td>
                  <td>{pct(c.rules.depositRate, 0)}</td>
                  <td className="small">
                    {c.rules.omitPaymentCancellationClauses ? <Pill tone="purple">{t.admin.omitClauses}</Pill> : null}
                    {c.rules.specialClauses.length ? <span className="muted"> +{c.rules.specialClauses.length}{L(' madde', ' clauses')}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function CustomerEditor({ customer, onClose, onSaved, onOpenSurvivor }: { customer: Customer | null; onClose: () => void; onSaved: (c: Customer) => void; onOpenSurvivor?: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const [c, setC] = useState<Partial<Customer>>(customer ?? { name: '', shortCode: '', contacts: [], rules: DEFAULT_CUSTOMER_RULES, taxOffice: null, taxNumber: null, billingAddress: null });
  const rules = c.rules ?? DEFAULT_CUSTOMER_RULES;
  const setRules = (p: Partial<CustomerRules>) => setC({ ...c, rules: { ...rules, ...p } });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Card title={customer ? customer.name : t.admin.newCustomer}>
      {customer?.mergedInto ? <MergedBanner name={customer.mergedIntoName} onOpen={onOpenSurvivor ? () => onOpenSurvivor(customer.mergedInto!) : undefined} /> : null}
      <div className="form-grid">
        <TextInput label={t.common.name} value={c.name ?? ''} onChange={(e) => setC({ ...c, name: e.target.value })} required />
        <TextInput label={t.admin.shortCode} value={c.shortCode ?? ''} onChange={(e) => setC({ ...c, shortCode: e.target.value.toUpperCase() })} required maxLength={12} />
        <TextInput label={L('Vergi dairesi', 'Tax office')} value={c.taxOffice ?? ''} onChange={(e) => setC({ ...c, taxOffice: e.target.value || null })} />
        <TextInput label={L('Vergi no', 'Tax ID')} value={c.taxNumber ?? ''} onChange={(e) => setC({ ...c, taxNumber: e.target.value || null })} />
        <TextArea label={L('Fatura adresi', 'Billing address')} className="span-full" rows={2} value={c.billingAddress ?? ''} onChange={(e) => setC({ ...c, billingAddress: e.target.value || null })} />
      </div>
      <h3 className="section-title">{t.admin.perCustomerRules}</h3>
      <div className="form-grid">
        <Select label={t.admin.firmApproval} value={rules.firmApproval} onChange={(e) => setRules({ firmApproval: e.target.value as CustomerRules['firmApproval'] })}>
          <option value="signed_or_po">{t.admin.firmSigned}</option>
          <option value="online">{t.admin.firmOnline}</option>
        </Select>
        <TextInput label={`${t.admin.depositRate} (%)`} type="number" min={0} max={100} value={Math.round(rules.depositRate * 100)} onChange={(e) => setRules({ depositRate: Number(e.target.value) / 100 })} />
        <Select label={t.admin.preferredLanguage} value={rules.preferredLanguage} onChange={(e) => setRules({ preferredLanguage: e.target.value as Language })}>
          {LANGUAGES.map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
        </Select>
        <Select label={t.admin.preferredCurrency} value={rules.preferredCurrency ?? ''} onChange={(e) => setRules({ preferredCurrency: (e.target.value || null) as Currency | null })}>
          <option value="">{v5.currencyAuto}</option>
          {CURRENCIES.map((cur) => <option key={cur}>{cur}</option>)}
        </Select>
        {/* PRD v0.5 §20.8 kurumsal müşteri */}
        <label className="check"><input type="checkbox" checked={!!rules.poRequired} onChange={(e) => setRules({ poRequired: e.target.checked })} /> <span>{v5.customer.poRequired}</span></label>
        <Select label={v5.customer.paymentTerm} value={String(rules.paymentTermDays ?? '')} onChange={(e) => setRules({ paymentTermDays: e.target.value ? Number(e.target.value) : null })}>
          <option value="">{v5.customer.noTerm}</option>
          {[30, 60, 90].map((d) => <option key={d} value={d}>{d}</option>)}
        </Select>
        <div className="span-full">
          <Checkbox label={t.admin.omitClauses} checked={rules.omitPaymentCancellationClauses} onChange={(v) => setRules({ omitPaymentCancellationClauses: v })} />
        </div>
        <TextArea label={t.admin.specialClauses} className="span-full" rows={3} value={rules.specialClauses.join('\n')} onChange={(e) => setRules({ specialClauses: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} />
        <ComplianceRulesEditor value={rules.complianceRules ?? []} onChange={(v) => setRules({ complianceRules: v })} />
      </div>
      {customer ? <CustomerDocuments customerId={customer.id} /> : null}
      <InlineError message={error} />
      <div className="row-end">
        <Button variant="ghost" onClick={onClose}>{t.common.cancel}</Button>
        <Button busy={busy} disabled={!c.name || !c.shortCode} onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const saved = customer ? await api.customers.patch(customer.id, c) : await api.customers.create(c);
            toast(t.common.saved);
            onSaved(saved);
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}>{t.common.save}</Button>
      </div>
    </Card>
  );
}

// PRD v0.5 §20.8 — corporate customer: compliance rule set (salesperson adds on request) + documents we provided (with expiry).
// Simple lists, sensible defaults, advanced bits collapsed.
import { useState } from 'react';
import { L } from '../i18n';
import type { CustomerComplianceRule, CustomerDocument } from '@mice/shared';
import { v05aApi } from '../api/v05aClient';
import { errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { v5 } from '../i18n/v05a';
import { date } from '../lib/format';
import { Button, Pill, Select, TextInput } from './ui';
import { useToast } from './Toast';

export function ComplianceRulesEditor({ value, onChange }: { value: CustomerComplianceRule[]; onChange: (v: CustomerComplianceRule[]) => void }) {
  const [type, setType] = useState<CustomerComplianceRule['type']>('max_per_person');
  const [amount, setAmount] = useState('');
  const [keyword, setKeyword] = useState('');
  const [text, setText] = useState('');
  // v0.5-C: on field extras the rule warns by default; "engelle" only when the customer asks for a hard stop
  const [block, setBlock] = useState(false);
  const add = () => {
    const r: CustomerComplianceRule = {
      id: `r${Date.now().toString(36)}`, type, text: text.trim() || (type === 'max_per_person' ? L(`Kişi başı en fazla ${amount} EUR`, `At most ${amount} EUR per person`) : type === 'forbidden_keyword' ? L(`${keyword} yok`, `No ${keyword}`) : ''),
      ...(type === 'max_per_person' ? { amount: Number(amount) || null, currency: 'EUR' as const } : {}),
      ...(type === 'forbidden_keyword' ? { keyword: keyword.trim() } : {}),
      ...(type !== 'note' && block ? { enforcement: 'block' as const } : {}),
    };
    if (!r.text) return;
    onChange([...value, r]);
    setAmount(''); setKeyword(''); setText(''); setBlock(false);
  };
  return (
    <details className="more span-full">
      <summary>{v5.customer.compliance}{value.length ? ` (${value.length})` : ''}</summary>
      <ul className="bullets">
        {value.map((r) => (
          <li key={r.id} className="row">
            <span className="small"><Pill tone="purple">{v5.customer.ruleType[r.type]}</Pill> {r.text}{r.enforcement === 'block' ? <> <Pill tone="danger">{L('Sahada engeller', 'Blocks in the field')}</Pill></> : null}</span>
            <button type="button" className="link-btn small" onClick={() => onChange(value.filter((x) => x.id !== r.id))}>{L('Kaldır', 'Remove')}</button>
          </li>
        ))}
      </ul>
      <div className="grid-2">
        <Select label={L('Kural türü', 'Rule type')} value={type} onChange={(e) => setType(e.target.value as CustomerComplianceRule['type'])}>
          {(['max_per_person', 'forbidden_keyword', 'note'] as const).map((k) => <option key={k} value={k}>{v5.customer.ruleType[k]}</option>)}
        </Select>
        {type === 'max_per_person' ? <TextInput label={`${v5.customer.amount} (EUR)`} type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} /> : null}
        {type === 'forbidden_keyword' ? <TextInput label={v5.customer.keyword} value={keyword} onChange={(e) => setKeyword(e.target.value)} /> : null}
        <TextInput label={v5.customer.text} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {type !== 'note' ? (
        <label className="checkbox small">
          <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
          <span>{L('Sahada ekstra girişini engelle (varsayılan: yalnız uyar)', 'Block extra entries in the field (default: warn only)')}</span>
        </label>
      ) : null}
      <div className="row-end"><Button size="sm" variant="secondary" icon="plus" onClick={add}>{v5.customer.addRule}</Button></div>
    </details>
  );
}

const EXPIRY_TONE = { expired: 'danger', expiring: 'warning', ok: 'success', no_expiry: 'neutral' } as const;

export function CustomerDocuments({ customerId }: { customerId: string }) {
  const toast = useToast();
  const res = useApi(() => v05aApi.customerDocuments(customerId), [customerId]);
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const docs: CustomerDocument[] = res.data ?? [];
  return (
    <details className="more">
      <summary>{v5.customer.documents}{docs.length ? ` (${docs.length})` : ''}</summary>
      <ul className="bullets">
        {docs.map((d) => (
          <li key={d.id} className="row">
            <span className="small">{d.title}{d.validUntil ? ` — ${date(d.validUntil)}` : ''} <Pill tone={EXPIRY_TONE[d.expiry]}>{v5.customer.expiry[d.expiry]}</Pill></span>
            <button type="button" className="link-btn small" onClick={async () => { await v05aApi.archiveCustomerDocument(d.id); res.reload(); }}>{L('Arşivle', 'Archive')}</button>
          </li>
        ))}
      </ul>
      <div className="grid-2">
        <TextInput label={v5.customer.docTitle} value={title} placeholder={L('Etik sözleşmesi', 'Code of ethics')} onChange={(e) => setTitle(e.target.value)} />
        <TextInput label={v5.customer.validUntil} type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
      </div>
      <div className="row-end">
        <Button size="sm" variant="secondary" icon="plus" busy={busy} disabled={!title.trim()} onClick={async () => {
          setBusy(true);
          try {
            await v05aApi.addCustomerDocument(customerId, { title: title.trim(), validUntil: validUntil || null });
            setTitle(''); setValidUntil('');
            res.reload();
          } catch (e) {
            toast(errorMessage(e), 'danger');
          } finally {
            setBusy(false);
          }
        }}>{v5.customer.addDoc}</Button>
      </div>
    </details>
  );
}

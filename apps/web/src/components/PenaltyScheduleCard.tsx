// PRD v0.5 §20.3 — structured cancellation / attrition schedule: AI proposal → team verification. Unverified = never calculated.
import { useState } from 'react';
import { L } from '../i18n';
import type { PenaltySchedule, SupplierOffer } from '@mice/shared';
import { errorMessage } from '../api/client';
import { v05aApi } from '../api/v05aClient';
import { v5 } from '../i18n/v05a';
import { Button, Callout, Pill, TextInput } from './ui';
import { useToast } from './Toast';

const DEFAULT: PenaltySchedule = { cancellation: [{ minDaysBefore: 30, pct: 0 }, { minDaysBefore: 15, pct: 0.5 }, { minDaysBefore: 0, pct: 1 }], attrition: { freePct: 0.1, penaltyPct: 1 } };
const STATUS_TONE = { none: 'neutral', proposed: 'warning', verified: 'success', supplier_form: 'accent' } as const;

export function PenaltyStatusPill({ offer }: { offer: SupplierOffer }) {
  const st = offer.penaltyScheduleStatus ?? 'none';
  return <Pill tone={STATUS_TONE[st]}>{v5.penalty.status[st]}</Pill>;
}

export function PenaltyScheduleCard({ offer, onSaved, onClose }: { offer: SupplierOffer; onSaved: () => void; onClose: () => void }) {
  const toast = useToast();
  const [s, setS] = useState<PenaltySchedule>(offer.penaltySchedule ?? DEFAULT);
  const [busy, setBusy] = useState(false);
  const setTier = (i: number, k: 'minDaysBefore' | 'pct', v: number) => setS((x) => ({ ...x, cancellation: x.cancellation.map((t, j) => (j === i ? { ...t, [k]: v } : t)) }));
  return (
    <Callout tone="accent" icon="doc" title={v5.penalty.title}>
      <div className="stack stack--sm">
        <div><PenaltyStatusPill offer={offer} /></div>
        {offer.cancellationTerms ? <p className="small muted">“{offer.cancellationTerms}”</p> : null}
        <p className="small">{v5.penalty.hint}</p>
        {s.cancellation.map((t, i) => (
          <div key={i} className="row">
            <TextInput label={v5.penalty.days} type="number" min={0} value={t.minDaysBefore} onChange={(e) => setTier(i, 'minDaysBefore', Number(e.target.value))} />
            <TextInput label={v5.penalty.pct} type="number" min={0} max={100} value={Math.round(t.pct * 100)} onChange={(e) => setTier(i, 'pct', Number(e.target.value) / 100)} />
            <button type="button" className="link-btn small" onClick={() => setS((x) => ({ ...x, cancellation: x.cancellation.filter((_, j) => j !== i) }))}>{L('Kaldır', 'Remove')}</button>
          </div>
        ))}
        <div><Button size="sm" variant="ghost" icon="plus" onClick={() => setS((x) => ({ ...x, cancellation: [...x.cancellation, { minDaysBefore: 0, pct: 1 }] }))}>{v5.penalty.addTier}</Button></div>
        <details className="more">
          <summary>{v5.penalty.attrition}</summary>
          <div className="row">
            <TextInput label={v5.penalty.freePct} type="number" min={0} max={100} value={Math.round((s.attrition?.freePct ?? 0) * 100)} onChange={(e) => setS((x) => ({ ...x, attrition: { freePct: Number(e.target.value) / 100, penaltyPct: x.attrition?.penaltyPct ?? 1 } }))} />
            <TextInput label={v5.penalty.penaltyPct} type="number" min={0} max={100} value={Math.round((s.attrition?.penaltyPct ?? 1) * 100)} onChange={(e) => setS((x) => ({ ...x, attrition: { freePct: x.attrition?.freePct ?? 0, penaltyPct: Number(e.target.value) / 100 } }))} />
          </div>
        </details>
        <div className="row-end">
          <Button size="sm" variant="ghost" onClick={onClose}>{L('Kapat', 'Close')}</Button>
          {offer.cancellationTerms || offer.attritionTerms ? (
            <Button size="sm" variant="secondary" onClick={async () => {
              try { const o = await v05aApi.extractPenalty(offer.id); if (o.penaltySchedule) setS(o.penaltySchedule); } catch (e) { toast(errorMessage(e), 'danger'); }
            }}>{v5.penalty.read}</Button>
          ) : null}
          <Button size="sm" icon="check" busy={busy} onClick={async () => {
            setBusy(true);
            try { await v05aApi.verifyPenalty(offer.id, s); toast(v5.penalty.saved); onSaved(); } catch (e) { toast(errorMessage(e), 'danger'); } finally { setBusy(false); }
          }}>{v5.penalty.verify}</Button>
        </div>
      </div>
    </Callout>
  );
}

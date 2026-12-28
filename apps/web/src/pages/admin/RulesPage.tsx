import { useEffect, useState } from 'react';
import { DEFAULT_RULES, type MarkupTier, type TenantRules } from '@mice/shared';
import { api, errorMessage } from '../../api/client';
import { useApi } from '../../api/hooks';
import { useAuth } from '../../auth/AuthContext';
import { useT } from '../../i18n';
import { marginFromMarkup, pct } from '../../lib/format';
import { useToast } from '../../components/Toast';
import { Button, Card, ErrorBox, InlineError, Loading } from '../../components/ui';
import { ProductDecisionRules } from '../../components/ProductDecisionRules';
import { MoneyRules } from '../../components/MoneyRules';
import { v6 } from '../../i18n/v06ui';
import { pv } from '../../i18n/v06privacy';

/** Keys whose values are fractions → edited as %. */
const FRACTION_KEYS = new Set<keyof TenantRules>(['targetMarginMin', 'goodPriceAdvantage', 'goodPriceVsMedian', 'automationSampleRate', 'aiConfidenceThreshold', 'accommodationTaxRate']);
/** The scalar rules, in plain-language groups so the page reads as a few short lists instead of one wall of 25 fields. */
const SCALAR_GROUP_KEYS: { id: 'quote' | 'supplier' | 'field' | 'auto' | 'privacy'; keys: (keyof TenantRules)[] }[] = [
  { id: 'quote', keys: ['targetMarginMin', 'goodPriceAdvantage', 'goodPriceVsMedian', 'customerOptionBusinessDays', 'quoteTargetBusinessDays', 'quoteFollowupBusinessDays', 'optionExpiryWarningDays', 'quoteOptionsMin', 'quoteOptionsMax', 'accommodationTaxRate'] },
  { id: 'supplier', keys: ['rfqMinSuppliers', 'rfqMaxSuppliers', 'rfqReminderHours', 'rfqCallTaskHours', 'maxNegotiationRounds', 'lowSupplierScore'] },
  { id: 'field', keys: ['fieldExtraPerItemLimitTry', 'fieldExtraPerProjectLimitTry', 'unbilledPaymentEscalationDays', 'closingDeadlineDays'] },
  { id: 'auto', keys: ['automationPromotionThreshold', 'automationSampleRate', 'aiConfidenceThreshold', 'criticalPushFallbackMinutes', 'guestDataRetentionDays'] },
  // v0.6 K-1 kişi verisi gizliliği
  { id: 'privacy', keys: ['contactRevealDailyLimit', 'bulkDataAccessMaxDays'] },
];

/** [Ürün kararı] boolean rules (docs/09 G-15 … G-17); defaults are the conservative option. */
const PRODUCT_TOGGLE_KEYS = ['hideCustomerFromSuppliers', 'fieldRoleCanSeeFinancials'] as const;
/** Candidates for `neverAutomateKinds` (AI action types / decision kinds that a promotion could otherwise automate). */
const AUTOMATABLE_KEYS = ['customer_quote', 'quote_approval', 'margin_override', 'rfq_send', 'negotiation_message', 'option_extension_request', 'revision_request', 'team_assignment', 'low_confidence_payment_match'];

/** §8 Blok 5 — "Kod değil tablo; yönetici değiştirir." Admin only; AI can never call PATCH /rules. */
export function RulesPage() {
  const t = useT();
  const toast = useToast();
  const { isAdmin } = useAuth();
  const res = useApi(() => api.rules.get(), []);
  const [rules, setRules] = useState<TenantRules | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (res.data) setRules({ ...DEFAULT_RULES, ...res.data });
  }, [res.data]);

  if (res.error && !res.data) return <ErrorBox error={res.error} onRetry={() => void res.reload()} />;
  if (!rules) return <Loading />;

  // baseline = what the form was filled with: a key an older API does not return yet (default) is not a change
  const baseline: TenantRules = { ...DEFAULT_RULES, ...res.data };
  const changed = (Object.keys(rules) as (keyof TenantRules)[]).filter((k) => JSON.stringify(rules[k]) !== JSON.stringify(baseline[k]));
  const setTier = (i: number, patch: Partial<MarkupTier>) => setRules({ ...rules, markupTiers: rules.markupTiers.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  return (
    <div className="stack stack--lg">
      <MoneyRules isAdmin={isAdmin} />
      <Card title={t.admin.markupTiers} padded={false}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.admin.minAdvantage}</th>
                <th scope="col">{t.admin.markup} {v6.rulesX.byCost}</th>
                <th scope="col">{t.admin.impliedMargin} {v6.rulesX.bySale}</th>
                <th scope="col"><span className="sr-only">{v6.projectPage.action}</span></th>
              </tr>
            </thead>
            <tbody>
              {[...rules.markupTiers].map((tier, i) => (
                <tr key={i}>
                  <td>
                    <label className="sr-only" htmlFor={`tier-a-${i}`}>{t.admin.minAdvantage}</label>
                    <span className="input-affix"><input id={`tier-a-${i}`} className="input input--sm" type="number" step="0.5" disabled={!isAdmin} value={+(tier.minAdvantage * 100).toFixed(2)} onChange={(e) => setTier(i, { minAdvantage: Number(e.target.value) / 100 })} /><span>%</span></span>
                  </td>
                  <td>
                    <label className="sr-only" htmlFor={`tier-m-${i}`}>{t.admin.markup}</label>
                    <span className="input-affix"><input id={`tier-m-${i}`} className="input input--sm" type="number" step="0.5" disabled={!isAdmin} value={+(tier.markup * 100).toFixed(2)} onChange={(e) => setTier(i, { markup: Number(e.target.value) / 100 })} /><span>%</span></span>
                  </td>
                  <td className="muted">{pct(marginFromMarkup(tier.markup))}</td>
                  <td className="num">{isAdmin && rules.markupTiers.length > 1 ? <Button size="sm" variant="ghost" icon="x" onClick={() => setRules({ ...rules, markupTiers: rules.markupTiers.filter((_, j) => j !== i) })}>{t.common.remove}</Button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {isAdmin ? (
          <div className="card--padded">
            <Button size="sm" variant="ghost" icon="plus" onClick={() => {
              const last = rules.markupTiers[rules.markupTiers.length - 1];
              setRules({ ...rules, markupTiers: [...rules.markupTiers, { minAdvantage: (last?.minAdvantage ?? 0) + 0.05, markup: (last?.markup ?? 0.05) + 0.05 }] });
            }}>{t.admin.addTier}</Button>
          </div>
        ) : null}
      </Card>

      {rules.supplierSeasonMarkups?.length || rules.supplierRfqHours?.length ? (
        <Card title={v6.rulesX.scoped} padded={false}>
          <div className="table-wrap">
            <table className="table table--compact">
              <thead><tr><th scope="col">{v6.rulesX.supplier}</th><th scope="col">{v6.rulesX.rule}</th><th scope="col">{v6.rulesX.value}</th><th scope="col"><span className="sr-only">{v6.projectPage.action}</span></th></tr></thead>
              <tbody>
                {(rules.supplierSeasonMarkups ?? []).map((o, i) => (
                  <tr key={`s${i}`}>
                    <td>{o.supplierName ?? o.supplierId}</td>
                    <td>{v6.rulesX.season(o.months.join(', '))}</td>
                    <td className="num">{pct(o.markup)}</td>
                    <td className="num">{isAdmin ? <Button size="sm" variant="ghost" icon="x" onClick={() => setRules({ ...rules, supplierSeasonMarkups: rules.supplierSeasonMarkups.filter((_, j) => j !== i) })}>{t.common.remove}</Button> : null}</td>
                  </tr>
                ))}
                {(rules.supplierRfqHours ?? []).map((o, i) => (
                  <tr key={`r${i}`}>
                    <td>{o.supplierName ?? o.supplierId}</td>
                    <td>{v6.rulesX.rfqHours}</td>
                    <td className="num">{o.reminderHours} / {o.callTaskHours} {v6.rulesX.hoursShort}</td>
                    <td className="num">{isAdmin ? <Button size="sm" variant="ghost" icon="x" onClick={() => setRules({ ...rules, supplierRfqHours: rules.supplierRfqHours.filter((_, j) => j !== i) })}>{t.common.remove}</Button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card title={t.admin.rules}>
        {SCALAR_GROUP_KEYS.map((g) => (
          <section key={g.id} className="rules-group">
            <h3 className="rules-group__title">{g.id === 'privacy' ? pv.rules.group : v6.rulesX.groups[g.id]}</h3>
            <div className="rules-grid">
              {g.keys.map((k) => {
                const v = rules[k] as number;
                const frac = FRACTION_KEYS.has(k);
                const id = `rule-${k}`;
                return (
                  <div key={k} className={`field ${changed.includes(k) ? 'field--changed' : ''}`}>
                    <label className="field__label" htmlFor={id}>{t.ruleLabels[k] ?? pv.rules[k] ?? k}</label>
                    <span className="input-affix">
                      <input id={id} className="input" type="number" step="any" disabled={!isAdmin} value={frac ? +(v * 100).toFixed(4) : v} onChange={(e) => setRules({ ...rules, [k]: frac ? Number(e.target.value) / 100 : Number(e.target.value) })} />
                      {frac ? <span>%</span> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        <section className="rules-group">
          <h3 className="rules-group__title">{v6.rulesX.groups.general}</h3>
        <div className="rules-grid">
          <div className="field">
            <label className="field__label" htmlFor="rule-prefix">{t.ruleLabels.projectCodePrefix}</label>
            <input id="rule-prefix" className="input" disabled={!isAdmin} value={rules.projectCodePrefix} onChange={(e) => setRules({ ...rules, projectCodePrefix: e.target.value })} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="rule-vat-acc">{v6.rulesX.vat}</label>
            <span className="row">
              <span className="input-affix"><input id="rule-vat-acc" className="input" type="number" disabled={!isAdmin} value={+(rules.vatRates.accommodation * 100).toFixed(2)} onChange={(e) => setRules({ ...rules, vatRates: { ...rules.vatRates, accommodation: Number(e.target.value) / 100 } })} /><span>%</span></span>
              <span className="input-affix"><input aria-label={v6.rulesX.vatService} className="input" type="number" disabled={!isAdmin} value={+(rules.vatRates.service * 100).toFixed(2)} onChange={(e) => setRules({ ...rules, vatRates: { ...rules.vatRates, service: Number(e.target.value) / 100 } })} /><span>%</span></span>
            </span>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="rule-bh">{v6.rulesX.hours}</label>
            <span className="row">
              <input id="rule-bh" className="input" type="time" disabled={!isAdmin} value={rules.businessHours.start} onChange={(e) => setRules({ ...rules, businessHours: { ...rules.businessHours, start: e.target.value } })} />
              <input aria-label={v6.rulesX.hoursEnd} className="input" type="time" disabled={!isAdmin} value={rules.businessHours.end} onChange={(e) => setRules({ ...rules, businessHours: { ...rules.businessHours, end: e.target.value } })} />
            </span>
          </div>
        </div>
        </section>
      </Card>

      <Card title={v6.rulesX.product}>
        <p className="muted small">{v6.rulesX.productHint}</p>
        <div className="stack">
          {PRODUCT_TOGGLE_KEYS.map((key) => { const label = key === 'hideCustomerFromSuppliers' ? v6.rulesX.hideCustomer : v6.rulesX.fieldFin; const hint = key === 'hideCustomerFromSuppliers' ? v6.rulesX.hideCustomerHint : v6.rulesX.fieldFinHint; return (
            <label key={key} className={`row ${changed.includes(key) ? 'field--changed' : ''}`}>
              <input type="checkbox" disabled={!isAdmin} checked={rules[key] === true} onChange={(e) => setRules({ ...rules, [key]: e.target.checked })} />
              <span><strong>{label}</strong><br /><span className="muted small">{hint}</span></span>
            </label>
          ); })}
          <fieldset className={`field ${changed.includes('neverAutomateKinds') ? 'field--changed' : ''}`}>
            <legend className="field__label">{v6.rulesX.neverAuto}</legend>
            {AUTOMATABLE_KEYS.map((key) => (
              <label key={key} className="row">
                <input type="checkbox" disabled={!isAdmin} checked={rules.neverAutomateKinds.includes(key)}
                  onChange={(e) => setRules({ ...rules, neverAutomateKinds: e.target.checked ? [...rules.neverAutomateKinds, key] : rules.neverAutomateKinds.filter((x) => x !== key) })} />
                <span title={key}>{v6.rulesX.automatable[key]}</span>
              </label>
            ))}
          </fieldset>
          <label className={`field ${changed.includes('fxRateTypeForReporting') ? 'field--changed' : ''}`}>
            <span className="field__label">{v6.rulesX.fxType}</span>
            <select className="input select" disabled={!isAdmin} value={rules.fxRateTypeForReporting ?? 'tcmb_forex_buying'}
              onChange={(e) => setRules({ ...rules, fxRateTypeForReporting: e.target.value as TenantRules['fxRateTypeForReporting'] })}>
              <option value="tcmb_forex_buying">{v6.rulesX.fxBuying}</option>
              <option value="tcmb_forex_selling">{v6.rulesX.fxSelling}</option>
              <option value="tcmb_banknote_buying">{v6.rulesX.fxNoteBuying}</option>
              <option value="tcmb_banknote_selling">{v6.rulesX.fxNoteSelling}</option>
            </select>
          </label>
          <label className={`field ${changed.includes('fieldExtraComplianceDefault') ? 'field--changed' : ''}`}>
            <span className="field__label">{v6.rulesX.compliance}</span>
            <select className="input select" disabled={!isAdmin} value={rules.fieldExtraComplianceDefault ?? 'warn'}
              onChange={(e) => setRules({ ...rules, fieldExtraComplianceDefault: e.target.value as TenantRules['fieldExtraComplianceDefault'] })}>
              <option value="warn">{v6.rulesX.complianceWarn}</option>
              <option value="block">{v6.rulesX.complianceBlock}</option>
            </select>
          </label>
          <label className={`row ${changed.includes('showAgencyTimeForForeignEvents') ? 'field--changed' : ''}`}>
            <input type="checkbox" disabled={!isAdmin} checked={rules.showAgencyTimeForForeignEvents !== false}
              onChange={(e) => setRules({ ...rules, showAgencyTimeForForeignEvents: e.target.checked })} />
            <span><strong>{v6.rulesX.foreignTime}</strong><br /><span className="muted small">{v6.rulesX.foreignTimeHint}</span></span>
          </label>
        </div>
      </Card>

      <ProductDecisionRules rules={rules} setRules={setRules} changed={changed} isAdmin={isAdmin} />

      {isAdmin ? (
        <div className="sticky-actions">
          <InlineError message={error} />
          <span className="muted small">{changed.length ? v6.rulesX.changes(changed.length) : ''}</span>
          <Button variant="ghost" disabled={!changed.length} onClick={() => setRules({ ...DEFAULT_RULES, ...res.data! })}>{t.common.cancel}</Button>
          <Button busy={busy} disabled={!changed.length} onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const patch = Object.fromEntries(changed.map((k) => [k, rules[k]])) as Partial<TenantRules>;
              res.setData(await api.rules.patch(patch));
              toast(t.admin.rulesSaved);
            } catch (e) {
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}>{t.common.save}</Button>
        </div>
      ) : null}
    </div>
  );
}

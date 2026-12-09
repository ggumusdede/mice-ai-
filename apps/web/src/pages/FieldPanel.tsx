import { useMemo, useState, type FormEvent } from 'react';
import { DEFAULT_RULES, type FieldExtra, type FieldExtraInput, type FieldIssueInput, type Project } from '@mice/shared';
import { api, errorMessage } from '../api/client';
import { useApi } from '../api/hooks';
import { getLocale, useT, L } from '../i18n';
import { date, dateRange, dateTime, todayISO, tl } from '../lib/format';
import { extraLimitStatus } from '../lib/fieldLimits';
import { dualTime, eventLocalToday, isToday, isUpcoming, wallTimeIn } from '../lib/fieldDates';
import { useOfflineQueue } from '../lib/OfflineQueueProvider';
import { FieldPackCard } from '../components/FieldPackCard';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { Button, Callout, CopyLink, EmptyState, ErrorBox, InlineError, Loading, Pill, Segmented } from '../components/ui';
import { v6 } from '../i18n/v06ui';

export function FieldPanelPage() {
  const t = useT();
  const today = todayISO();
  const projects = useApi(() => api.projects.list({ outcome: 'won' }), []);
  const rules = useApi(() => api.rules.get().catch(() => DEFAULT_RULES), []);
  const OFFICE_TZ = rules.data?.businessHours?.timezone ?? DEFAULT_RULES.businessHours.timezone;
  // v0.5-C §20.11: "today" is the event's local date (an event abroad may already / still be on another day)
  const todays = useMemo(() => (projects.data ?? []).filter((p) => isToday(p, eventLocalToday(p))), [projects.data, today]);
  const upcoming = useMemo(
    () => (projects.data ?? []).filter((p) => isUpcoming(p, eventLocalToday(p))).sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? '')),
    [projects.data, today],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = [...todays, ...upcoming].find((p) => p.id === (selectedId ?? todays[0]?.id)) ?? null;
  const card = (p: Project) => (
    <li key={p.id}>
      <button type="button" className={`fproj ${selected?.id === p.id ? 'is-active' : ''}`} onClick={() => setSelectedId(p.id)} aria-pressed={selected?.id === p.id}>
        <span className="fproj__code mono">{p.code}</span>
        <span className="fproj__name">{p.customerName ?? p.title}</span>
        <span className="fproj__meta">{p.venueName ?? p.city ?? ''} · {dateRange(p.startDate, p.endDate)}</span>
        {isToday(p, eventLocalToday(p)) ? <Pill tone="success">{t.common.today}</Pill> : null}
        {p.eventTimezone && p.eventTimezone !== OFFICE_TZ ? <span className="fproj__meta">{L('Yerel saat', 'Local time')} {wallTimeIn(new Date().toISOString(), p.eventTimezone)}</span> : null}
      </button>
    </li>
  );
  const limits = { perItem: rules.data?.fieldExtraPerItemLimitTry ?? DEFAULT_RULES.fieldExtraPerItemLimitTry, perProject: rules.data?.fieldExtraPerProjectLimitTry ?? DEFAULT_RULES.fieldExtraPerProjectLimitTry };

  return (
    <div className="mobile-page field-panel">
      <header className="page-head page-head--large">
        <div>
          <p className="page-head__eyebrow">{new Intl.DateTimeFormat(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}</p>
          <h1 className="page-head__title">{t.field.title}</h1>
        </div>
      </header>
      <QueueIndicator />
      <FieldPackCard />

      {projects.error && !projects.data ? <ErrorBox error={projects.error} onRetry={() => void projects.reload()} /> : null}
      {projects.loading && !projects.data ? <Loading /> : null}

      {projects.data ? (
        <>
          <section aria-label={t.field.todayProjects} className="field-section">
            <h2 className="section-title">{t.field.todayProjects}</h2>
            {todays.length ? <ul className="field-projects">{todays.map(card)}</ul> : <EmptyState icon="field" title={t.field.noProjects} />}
          </section>
          <section aria-label={t.field.upcoming} className="field-section">
            <h2 className="section-title">{t.field.upcoming}</h2>
            {upcoming.length ? <ul className="field-projects">{upcoming.map(card)}</ul> : <p className="muted small">{t.field.noUpcoming}</p>}
          </section>
        </>
      ) : null}

      {selected ? (
        <>
          <FieldChecklist projectId={selected.id} eventTz={selected.eventTimezone} officeTz={OFFICE_TZ} />
          <IssueForm projectId={selected.id} />
          <ExtraForm projectId={selected.id} limits={limits} />
        </>
      ) : null}
    </div>
  );
}

function QueueIndicator() {
  const t = useT();
  const q = useOfflineQueue();
  if (q.online && !q.pending.length && !q.dropped.length) {
    return (
      <div className="netstate netstate--ok" role="status">
        <Icon name="cloud" size={16} /> {t.field.online}
      </div>
    );
  }
  return (
    <div className="stack stack--sm">
      <div className={`netstate ${q.online ? 'netstate--pending' : 'netstate--offline'}`} role="status" aria-live="polite">
        <Icon name={q.online ? 'cloud' : 'cloudOff'} size={16} />
        <span>{q.online ? t.field.online : t.field.offline}</span>
        {q.pending.length ? <span>· {t.field.offlineQueue(q.pending.length)}</span> : null}
        {q.online && q.pending.length ? (
          <Button size="sm" variant="ghost" busy={q.syncing} onClick={() => void q.flush()}>{t.field.syncNow}</Button>
        ) : null}
      </div>
      {q.pending.length ? (
        <ul className="queue-list">
          {q.pending.map((p) => <li key={p.id}><span>{p.label}</span><span className="muted small">{dateTime(new Date(p.createdAt).toISOString())}{p.attempts ? ` · ${p.attempts}×` : ''}</span></li>)}
        </ul>
      ) : null}
      {q.dropped.length ? (
        <Callout tone="danger" icon="alert" title={v6.fieldX.dropped}>
          <ul className="bullets">{q.dropped.map((d) => <li key={d.id}>{d.label}: {d.lastError}</li>)}</ul>
          <Button size="sm" variant="ghost" onClick={q.dismissDropped}>{t.common.close}</Button>
        </Callout>
      ) : null}
    </div>
  );
}

function FieldChecklist({ projectId, eventTz, officeTz }: { projectId: string; eventTz?: string | null; officeTz: string }) {
  const t = useT();
  const toast = useToast();
  const q = useOfflineQueue();
  const res = useApi(() => api.tasks.list({ mine: 1, status: 'open' }), []);
  const [done, setDone] = useState<Set<string>>(new Set());
  const tasks = (res.data ?? []).filter((x) => x.projectId === projectId);
  return (
    <section className="card card--padded" aria-label={t.field.checklist}>
      <h2 className="card__title">{t.field.checklist}</h2>
      {res.loading && !res.data ? <Loading /> : null}
      {res.data && !tasks.length ? <p className="muted">{t.ops.noTasks}</p> : null}
      <ul className="checklist checklist--touch">
        {tasks.map((task) => {
          const isDone = done.has(task.id);
          return (
            <li key={task.id} className={`checklist__item ${isDone ? 'is-ok' : ''}`}>
              <button
                type="button"
                className="checklist__toggle"
                aria-pressed={isDone}
                disabled={isDone}
                onClick={async () => {
                  setDone((s) => new Set(s).add(task.id));
                  try {
                    const r = await q.submit({ method: 'POST', path: `/tasks/${encodeURIComponent(task.id)}/complete`, body: {}, label: `✓ ${task.title}` });
                    if (r.queued) toast(t.common.offlineSaved, 'neutral');
                  } catch (e) {
                    setDone((s) => { const n = new Set(s); n.delete(task.id); return n; });
                    toast(errorMessage(e), 'danger');
                  }
                }}
              >
                <span className="checklist__icon" aria-hidden><Icon name={isDone ? 'check' : 'plus'} size={16} /></span>
                <span className="checklist__text">{splitCode(task.title)}{task.dueAt ? <span className="muted small"> · {date(task.dueAt, { day: 'numeric', month: 'short', ...(eventTz ? { timeZone: eventTz } : {}) })} {dualTime(task.dueAt, eventTz, officeTz)}</span> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function IssueForm({ projectId }: { projectId: string }) {
  const t = useT();
  const toast = useToast();
  const q = useOfflineQueue();
  const [f, setF] = useState<FieldIssueInput>({ description: '', severity: 'medium' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: FieldIssueInput = { ...f, description: f.description.trim(), occurredAt: new Date().toISOString() };
      const r = await q.submit({ method: 'POST', path: `/projects/${encodeURIComponent(projectId)}/field-issues`, body, label: `${L('Sorun', 'Issue')}: ${body.description.slice(0, 40)}` });
      toast(r.queued ? t.common.offlineSaved : t.common.saved, r.queued ? 'neutral' : 'success');
      setF({ description: '', severity: 'medium' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card card--padded stack" onSubmit={submit} aria-label={t.field.issue}>
      <h2 className="card__title">{t.field.issue}</h2>
      <label className="sr-only" htmlFor="issue-desc">{t.field.issue}</label>
      <textarea id="issue-desc" className="input textarea" rows={3} placeholder={t.field.issuePlaceholder} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required />
      <div className="field">
        <span className="field__label">{t.field.severity}</span>
        <Segmented label={t.field.severity} value={f.severity} onChange={(v) => setF({ ...f, severity: v })} options={(['low', 'medium', 'high'] as const).map((s) => ({ value: s, label: t.field.sev[s] }))} />
      </div>
      <InlineError message={error} />
      <Button type="submit" size="lg" className="btn--block" busy={busy} disabled={!f.description.trim()}>{t.field.logIssue}</Button>
    </form>
  );
}

function ExtraForm({ projectId, limits }: { projectId: string; limits: { perItem: number; perProject: number } }) {
  const t = useT();
  const toast = useToast();
  const q = useOfflineQueue();
  const extras = useApi(() => api.projects.fieldExtras(projectId), [projectId]);
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [phone, setPhone] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [compliance, setCompliance] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queuedForProject = q.pending
    .filter((p) => p.path === `/projects/${encodeURIComponent(projectId)}/field-extras`)
    .reduce((s, p) => s + ((p.body as FieldExtraInput)?.amountTry ?? 0), 0);
  const soFar = (extras.data ?? []).reduce((s, e) => s + e.amountTry, 0) + queuedForProject;
  const amt = Number(amount.replace(/\./g, '').replace(',', '.'));
  const status = extraLimitStatus(amt, soFar, limits);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!desc.trim() || !(amt > 0)) return;
    setBusy(true);
    setError(null);
    try {
      const body: FieldExtraInput = { description: desc.trim(), amountTry: amt, customerPhone: phone.trim() || undefined };
      const r = await q.submit<FieldExtra & { approvalLink?: string }>({ method: 'POST', path: `/projects/${encodeURIComponent(projectId)}/field-extras`, body, label: `${L('Ekstra', 'Extra')}: ${body.description.slice(0, 30)} · ${tl(amt)}` });
      toast(r.queued ? t.common.offlineSaved : t.common.saved, r.queued ? 'neutral' : 'success');
      // without a customer phone the one-time approval link is shared manually (e.g. WhatsApp)
      setLink(!r.queued && r.result?.approvalLink ? r.result.approvalLink : null);
      // v0.5-C §20.8: the customer's compliance rules only warn (the extra is recorded) unless a rule says "engelle"
      setCompliance(!r.queued ? (r.result?.complianceWarnings ?? []).map((w) => w.message) : []);
      setDesc('');
      setAmount('');
      if (!r.queued) void extras.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card card--padded stack" onSubmit={submit} aria-label={t.field.extra}>
      <h2 className="card__title">{t.field.extra}</h2>
      <p className="muted small">{t.field.limitInfo(tl(limits.perItem), tl(limits.perProject))}</p>
      <div className="field">
        <label className="field__label" htmlFor="x-desc">{t.field.extraDesc}</label>
        <input id="x-desc" className="input" value={desc} onChange={(e) => setDesc(e.target.value)} required placeholder={v6.fieldX.extraPlaceholder} />
      </div>
      <div className="field">
        <label className="field__label" htmlFor="x-amt">{t.field.extraAmount}</label>
        <input id="x-amt" className="input input--xl" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="0" />
      </div>
      <div className="field">
        <label className="field__label" htmlFor="x-phone">{t.field.customerPhone} <span className="muted">({t.common.optional})</span></label>
        <input id="x-phone" className="input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="limitbar" aria-live="polite">
        <div className="limitbar__row"><span>{t.field.projectTotal}</span><strong>{tl(soFar)} / {tl(limits.perProject)}</strong></div>
        <div className="limitbar__track" aria-hidden>
          <span className="limitbar__fill" style={{ width: `${Math.min(100, (soFar / limits.perProject) * 100)}%` }} />
          {amt > 0 ? <span className={`limitbar__add ${status.needsAdmin ? 'is-over' : ''}`} style={{ left: `${Math.min(100, (soFar / limits.perProject) * 100)}%`, width: `${Math.max(0, Math.min(100 - (soFar / limits.perProject) * 100, (amt / limits.perProject) * 100))}%` }} /> : null}
        </div>
        {amt > 0 ? (
          status.needsAdmin ? (
            <Callout tone="warning" icon="alert">{t.field.needsAdmin}</Callout>
          ) : (
            <Callout tone="success" icon="check">{t.field.withinLimits}</Callout>
          )
        ) : null}
      </div>
      <InlineError message={error} />
      {compliance.length ? (
        <Callout tone="warning" icon="alert" title={v6.fieldX.complianceTitle}>
          <ul className="bullets">{compliance.map((m, i) => <li key={i}>{m}</li>)}</ul>
          <span className="small">{v6.fieldX.extraSaved}</span>
        </Callout>
      ) : null}
      <Button type="submit" size="lg" className="btn--block" icon="send" busy={busy} disabled={!desc.trim() || !(amt > 0)}>{t.field.extraSubmit}</Button>
      {link ? (
        <div className="stack stack--sm">
          <span className="small muted">{t.field.approvalLink}</span>
          <CopyLink url={link} />
        </div>
      ) : null}

      {extras.data?.length ? (
        <ul className="list small">
          {extras.data.map((x) => (
            <li key={x.id} className="list__row">
              <span>{x.description}<span className="muted"> · {tl(x.amountTry)}</span>{x.complianceWarnings?.length ? <> <Pill tone="warning" icon="alert">{v6.fieldX.complianceTag}</Pill></> : null}</span>
              {x.customerApprovedAt ? <Pill tone="success" icon="check">{x.customerApproverName ?? t.ops.customerApproval}</Pill> : <Pill tone="warning">{t.ops.waitingApproval}</Pill>}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}

/** Task titles start with the project code ("PRJ-0004-…: Etkinlik günü kontrol listesi"): keep it for screen readers / search only. */
function splitCode(title: string) {
  const m = /^(PRJ-[\w-]+:\s*)(.+)$/.exec(title);
  return m ? <><span className="sr-only">{m[1]}</span>{m[2]}</> : title;
}

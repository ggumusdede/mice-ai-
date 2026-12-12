import { useState } from 'react';
import { DEFAULT_RULES, type FieldExtra, type Task } from '@mice/shared';
import { api, errorMessage } from '../../api/client';
import { useApi } from '../../api/hooks';
import { useT, L } from '../../i18n';
import { date, dateTime, tl } from '../../lib/format';
import { groupTasksByDay, taskTitleInProject } from '../../lib/tasks';
import { dualTime } from '../../lib/fieldDates';
import { useToast } from '../../components/Toast';
import { Button, Card, CopyLink, ErrorBox, InlineError, Loading, Pill } from '../../components/ui';
import { useProject } from './ProjectContext';
import { PostEventCard, ProgramCard, ScopeCard } from '../../components/EventScopeCards';
import { v6 } from '../../i18n/v06ui';

export function OperationsTab() {
  return (
    <div className="stack stack--lg">
      <div className="grid-2 grid-2--top">
        <TasksCalendar />
        <DailySummaryCard />
      </div>
      <FieldExtrasCard />
      <GuestsCard />
      {/* PRD v0.5 §20.10 / §20.11 */}
      <div className="grid-2 grid-2--top">
        <ProgramCard />
        <PostEventCard />
      </div>
      <ScopeCard />
    </div>
  );
}

function TasksCalendar() {
  const t = useT();
  const toast = useToast();
  const { detail, reload } = useProject();
  const groups = groupTasksByDay(detail.tasks);
  // v0.5-C §20.11: abroad, the contract deadlines / event-day tasks are in the event's local time — show it with the office time
  const evTz = detail.project.eventTimezone;
  const abroad = !!evTz && evTz !== DEFAULT_RULES.businessHours.timezone;
  const complete = async (task: Task) => {
    try {
      await api.tasks.complete(task.id);
      await reload();
    } catch (e) {
      toast(errorMessage(e), 'danger');
    }
  };
  return (
    <Card title={t.ops.calendar}>
      {groups.length ? (
        <ol className="cal">
          {groups.map((g) => (
            <li key={g.day} className={`cal__day ${g.overdue ? 'cal__day--overdue' : ''}`}>
              <div className="cal__date">
                <span className="cal__dnum">{g.day === 'none' ? '—' : date(g.day, { day: 'numeric' })}</span>
                <span className="cal__mon">{g.day === 'none' ? '' : date(g.day, { month: 'short', weekday: 'short' })}</span>
              </div>
              <ul className="cal__tasks">
                {g.tasks.map((task) => (
                  <li key={task.id} className={`cal__task ${task.status !== 'open' ? 'is-done' : ''}`}>
                    <span>{taskTitleInProject(task.title)}{abroad && task.dueAt && task.dueAt.length > 10 ? <span className="muted small"> · {dualTime(task.dueAt, evTz, DEFAULT_RULES.businessHours.timezone)}</span> : null}{task.source === 'ai' ? <Pill tone="purple">AI</Pill> : null}</span>
                    {task.status === 'open' ? (
                      <Button size="sm" variant="ghost" icon="check" onClick={() => void complete(task)} aria-label={`${t.ops.complete}: ${task.title}`}>{t.ops.complete}</Button>
                    ) : <Pill tone="success">{t.ops.complete}</Pill>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : <p className="muted">{t.ops.noTasks}</p>}
    </Card>
  );
}

function DailySummaryCard() {
  const t = useT();
  const { detail } = useProject();
  const res = useApi(() => api.projects.dailySummary(detail.project.id), [detail.project.id]);
  return (
    <Card title={t.ops.dailySummary}>
      {res.loading && !res.data ? <Loading /> : null}
      {res.data?.lines.length ? <ol className="summary-lines">{res.data.lines.map((l, i) => <li key={i}>{l}</li>)}</ol> : !res.loading ? <p className="muted">—</p> : null}
    </Card>
  );
}

function FieldExtrasCard() {
  const t = useT();
  const { detail } = useProject();
  const res = useApi(() => api.projects.fieldExtras(detail.project.id), [detail.project.id]);
  const total = (res.data ?? []).reduce((s, e) => s + e.amountTry, 0);
  return (
    <Card title={t.ops.extras} actions={res.data?.length ? <span className="small muted">{t.common.total}: {tl(total, 'detail')}</span> : null} padded={false}>
      {res.error ? <ErrorBox error={res.error} onRetry={() => void res.reload()} /> : null}
      {res.loading && !res.data ? <Loading /> : null}
      {res.data && !res.data.length ? <p className="muted card--padded">{t.ops.noExtras}</p> : null}
      {res.data?.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.common.description}</th>
                <th scope="col" className="num">{t.common.amount}</th>
                <th scope="col">{t.ops.customerApproval}</th>
                <th scope="col">{t.ops.reflect}</th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((x) => <ExtraRow key={x.id} x={x} onChange={(n) => res.setData((p) => (p ?? []).map((e) => (e.id === n.id ? n : e)))} />)}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

function ExtraRow({ x, onChange }: { x: FieldExtra; onChange: (x: FieldExtra) => void }) {
  const t = useT();
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reflect = async (reflected: boolean) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.fieldExtras.reflect(x.id, { reflected, reason: reflected ? undefined : reason.trim() }));
      setReasonOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <tr>
      <td>
        {x.description}
        <div className="muted small">{dateTime(x.createdAt)}</div>
        {x.needsAdminApproval ? <Pill tone="warning">{t.ops.needsAdmin}</Pill> : <Pill tone="success">{t.ops.withinLimit}</Pill>}
        {/* v0.5-C §20.8: customer compliance rule warning (recorded at entry; information, not a block) */}
        {x.complianceWarnings?.length ? <div className="small text-warning" data-testid="extra-compliance">{x.complianceWarnings.map((w) => w.message).join(' · ')}</div> : null}
      </td>
      <td className="num">{tl(x.amountTry, 'detail')}</td>
      <td>
        {x.customerApprovedAt ? (
          <><Pill tone="success" icon="check">{t.ops.approvedBy(x.customerApproverName ?? '')}</Pill><div className="muted small">{dateTime(x.customerApprovedAt)}</div></>
        ) : <Pill tone="warning">{t.ops.waitingApproval}</Pill>}
      </td>
      <td>
        {x.reflectedToCustomer === true ? <Pill tone="success">{t.ops.reflected}</Pill> : null}
        {x.reflectedToCustomer === false ? <><Pill tone="neutral">{t.ops.notReflected}</Pill><div className="small muted">{x.notReflectedReason}</div></> : null}
        {x.reflectedToCustomer === null ? (
          reasonOpen ? (
            <div className="stack stack--sm">
              <label className="sr-only" htmlFor={`nr-${x.id}`}>{t.ops.notReflectReason}</label>
              <input id={`nr-${x.id}`} className="input input--sm" placeholder={t.ops.notReflectReason} value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="row">
                <Button size="sm" variant="ghost" onClick={() => setReasonOpen(false)}>{t.common.cancel}</Button>
                <Button size="sm" busy={busy} disabled={!reason.trim()} onClick={() => void reflect(false)}>{t.common.save}</Button>
              </div>
            </div>
          ) : (
            <div className="row">
              <Button size="sm" variant="secondary" busy={busy} onClick={() => void reflect(true)}>{t.ops.reflect}</Button>
              <Button size="sm" variant="ghost" onClick={() => setReasonOpen(true)}>{t.ops.notReflect}</Button>
            </div>
          )
        ) : null}
        <InlineError message={error} />
      </td>
    </tr>
  );
}

function GuestsCard() {
  const t = useT();
  const toast = useToast();
  const { detail } = useProject();
  const res = useApi(() => api.projects.guests(detail.project.id), [detail.project.id]);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const consented = (res.data ?? []).filter((g) => g.consentReuse && !g.consentWithdrawnAt).length;
  return (
    <Card
      title={t.ops.guests}
      padded={false}
      actions={
        <div className="row">
        {res.data?.length ? <Button size="sm" variant="ghost" icon="doc" onClick={() => void api.projects.roomingListXlsx(detail.project.id, detail.project.code).catch((e) => toast(errorMessage(e), 'danger'))}>{t.ops.roomingExcel}</Button> : null}
        <Button size="sm" variant="secondary" icon="link" busy={busy} onClick={async () => {
          setBusy(true);
          try {
            setLink((await api.projects.roomingLink(detail.project.id)).url);
          } catch (e) {
            toast(errorMessage(e), 'danger');
          } finally {
            setBusy(false);
          }
        }}>{t.ops.roomingLink}</Button>
        </div>
      }
    >
      {link ? <div className="card--padded"><CopyLink url={link} /></div> : null}
      {res.error ? <div className="card--padded"><ErrorBox error={res.error} onRetry={() => void res.reload()} /></div> : null}
      {res.loading && !res.data ? <Loading /> : null}
      {res.data && !res.data.length ? <p className="muted card--padded">{t.ops.noGuests}</p> : null}
      {res.data?.length ? (
        <>
          <p className="small muted card--padded">{res.data.length} {L('misafir', 'guests')} · {t.ops.consentYes}: {consented}</p>
          <div className="table-wrap">
            <table className="table table--compact">
              <thead>
                <tr><th scope="col">{t.publicPages.fullName}</th><th scope="col">{t.ops.room}</th><th scope="col">{t.ops.arrival}</th><th scope="col">{t.ops.departure}</th><th scope="col">{t.ops.consent}</th></tr>
              </thead>
              <tbody>
                {res.data.map((g) => (
                  <tr key={g.id}>
                    <td>{g.anonymizedAt ? <span className="muted">{v6.ops2.anonymised}</span> : g.fullName}<div className="muted small">{[g.email, g.phone].filter(Boolean).join(' · ')}</div></td>
                    <td>{g.roomType ?? '—'}</td>
                    <td>{date(g.arrival)}</td>
                    <td>{date(g.departure)}</td>
                    <td>
                      {g.consentWithdrawnAt ? <Pill tone="warning">{t.ops.consentWithdrawn}</Pill> : g.consentReuse ? <Pill tone="success">{t.ops.consentYes}</Pill> : <Pill>{t.ops.consentNo}</Pill>}
                      {g.consentWithdrawnAt ? <div className="muted small">{date(g.consentWithdrawnAt)}</div> : null}
                      {g.retentionUntil && !g.consentReuse ? <div className="muted small">{L('Saklama', 'Retention')}: {date(g.retentionUntil)}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </Card>
  );
}

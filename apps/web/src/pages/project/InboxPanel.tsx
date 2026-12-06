// "Gelen kutusu" — inbound e-mail / WhatsApp messages linked to this project (sender, subject, time, resulting offer / intake).
import { Link } from 'react-router-dom';
import type { InboundMessageSummary } from '@mice/shared';
import { api } from '../../api/client';
import { useApi } from '../../api/hooks';
import { Card, EmptyState, ErrorBox, Pill, type Tone } from '../../components/ui';
import { dateTime } from '../../lib/format';
import { useProject } from './ProjectContext';
import { v6 } from '../../i18n/v06ui';

export const INBOUND_KIND_TONE: Record<string, Tone> = {
  new_request: 'accent', supplier_reply: 'success', supplier_message: 'warning', customer_reply: 'neutral', customer_revision: 'warning',
  customer_acceptance: 'purple', project_reply: 'neutral', extra_approval: 'success', auto_reply: 'neutral', rejected: 'danger', unlinked: 'warning',
};

export function inboundKind(kind: string | null): { label: string; tone: Tone } {
  if (kind && INBOUND_KIND_TONE[kind]) return { label: v6.inboundKind[kind] ?? kind, tone: INBOUND_KIND_TONE[kind] };
  return { label: v6.inboundKind.other, tone: 'neutral' };
}

export function InboxPanel() {
  const { detail } = useProject();
  const id = detail.project.id;
  const res = useApi(() => api.projects.inbound(id), [id]);
  return (
    <Card title={v6.inboxPanel.title} padded={false}>
      {res.error ? <div style={{ padding: 16 }}><ErrorBox error={res.error} onRetry={() => void res.reload()} /></div> : null}
      {!res.error && res.data && !res.data.length ? <EmptyState icon="check" title={v6.inboxPanel.empty} /> : null}
      {res.data?.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{v6.inboxPanel.sender}</th>
                <th scope="col">{v6.inboxPanel.subject}</th>
                <th scope="col">{v6.inboxPanel.time}</th>
                <th scope="col">{v6.inboxPanel.result}</th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((m) => <InboxRow key={m.id} m={m} projectId={id} />)}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

function InboxRow({ m, projectId }: { m: InboundMessageSummary; projectId: string }) {
  const k = inboundKind(m.kind);
  return (
    <tr>
      <td>
        <strong>{m.supplierName ?? m.senderName ?? m.fromAddress ?? '—'}</strong>
        <div className="muted small">{m.channel === 'whatsapp' ? 'WhatsApp' : v6.inboxPanel.email}{m.senderName && m.fromAddress ? ` · ${m.fromAddress}` : ''}</div>
      </td>
      <td className="col-notes">
        {m.subject ? <div>{m.subject}</div> : null}
        <div className="muted small">{m.preview.slice(0, 140)}</div>
        {m.attachments.length ? <div className="muted small">{v6.inboxPanel.attach}: {m.attachments.map((a) => `${a.filename}${a.accepted ? '' : ` (${v6.inboxPanel.rejected})`}`).join(', ')}</div> : null}
      </td>
      <td className="small">{dateTime(m.receivedAt)}</td>
      <td>
        <Pill tone={k.tone}>{k.label}</Pill>
        {m.status === 'needs_review' || m.status === 'failed' ? <div><Pill tone="warning" icon="alert">{v6.inboxPanel.review}</Pill></div> : null}
        {m.offerId ? <div className="small"><Link to={`/projeler/${projectId}/offers`}>{v6.inboxPanel.offer(m.offerVersion ?? '?')}</Link></div> : null}
        {m.intakeProjectId && m.intakeProjectId === projectId && m.kind === 'new_request' ? <div className="muted small">{v6.inboxPanel.fromRequest}</div> : null}
        {m.note ? <div className="muted small">{m.note}</div> : null}
      </td>
    </tr>
  );
}

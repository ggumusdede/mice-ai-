// v0.5 K-28 / panel E K6 "Sistem neyi ölçer / ölçmez" — the same page for every user, plain Turkish.
import { PageHeader } from '../components/AppShell';
import { Card } from '../components/ui';
import { v6 } from '../i18n/v06ui';

export function TransparencyPage() {
  return (
    <div className="page mobile-page">
      <PageHeader title={v6.transp.title} />
      <div className="stack stack--lg">
        <Card title={v6.transp.measures}><ul>{v6.transp.measureList.map((x) => <li key={x}>{x}</li>)}</ul></Card>
        <Card title={v6.transp.never}><ul>{v6.transp.neverList.map((x) => <li key={x}>{x}</li>)}</ul></Card>
        <Card title={v6.transp.how}>
          <p>{v6.transp.howText}</p>
          <p className="muted small">{v6.transp.notice}</p>
        </Card>
      </div>
    </div>
  );
}

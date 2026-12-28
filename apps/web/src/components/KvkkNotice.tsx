// KVKK aydınlatma metni link on public token pages (rule kvkkNoticeUrl, admin → Kurallar). Empty → neutral sentence.
import { v6 } from '../i18n/v06ui';
import { useApi } from '../api/hooks';
import { pilotApi, type KvkkPageKind } from '../api/pilotClient';

export function KvkkNotice({ kind, token }: { kind: KvkkPageKind; token: string }) {
  const res = useApi(() => pilotApi.kvkkNotice(kind, token), [kind, token]);
  const url = res.data?.url ?? null;
  return (
    <p className="muted small kvkk-notice" data-testid="kvkk-notice">
      {url ? (
        <>{v6.pub.kvkkText} <a href={url} target="_blank" rel="noopener noreferrer">{v6.pub.kvkkLink}</a></>
      ) : v6.pub.kvkkFallback}
    </p>
  );
}

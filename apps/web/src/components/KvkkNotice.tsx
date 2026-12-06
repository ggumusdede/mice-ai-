// KVKK aydınlatma metni link on public token pages (rule kvkkNoticeUrl, admin → Kurallar). Empty → neutral sentence.
import { KVKK_NOTICE_FALLBACK_TEXT } from '@mice/shared';
import { useApi } from '../api/hooks';
import { pilotApi, type KvkkPageKind } from '../api/pilotClient';

export function KvkkNotice({ kind, token }: { kind: KvkkPageKind; token: string }) {
  const res = useApi(() => pilotApi.kvkkNotice(kind, token), [kind, token]);
  const url = res.data?.url ?? null;
  return (
    <p className="muted small kvkk-notice" data-testid="kvkk-notice">
      {url ? (
        <>Kişisel verileriniz KVKK kapsamında işlenir: <a href={url} target="_blank" rel="noopener noreferrer">KVKK aydınlatma metni</a></>
      ) : KVKK_NOTICE_FALLBACK_TEXT}
    </p>
  );
}

// v0.5 "Ürün kararları" (docs/12): the owner's decisions as agency rules, grouped and collapsed — one short line per setting,
// sensible defaults, advanced items hidden until opened. Saved with the Rules page's own save bar (admin only).
import type { ReactNode } from 'react';
import { L } from '../i18n';
import type { TenantRules } from '@mice/shared';
import { Card, Pill } from './ui';
import { useApi } from '../api/hooks';
import { v05bApi } from '../api/v05bClient';
import { date } from '../lib/format';

type Bool = { [K in keyof TenantRules]: TenantRules[K] extends boolean ? K : never }[keyof TenantRules];
type Num = { [K in keyof TenantRules]: TenantRules[K] extends number ? K : never }[keyof TenantRules];

interface Props { rules: TenantRules; setRules: (r: TenantRules) => void; changed: (keyof TenantRules)[]; isAdmin: boolean }

/** The 17 cautious defaults of docs/11 §H (S-26), plain Turkish. `later` = the feature itself arrives in v0.6 (default kept). */
export const PANEL_DEFAULTS: { key: keyof TenantRules; label: string; later?: boolean }[] = [
  { key: 'negotiationUseHotelOwnPublicPrice', get label() { return L('1. Otelin kendi kamuya açık fiyatı pazarlıkta kullanılabilir (rakip fiyatı her zaman yasak)', '1. The hotel’s own public price may be used in negotiation (a competitor’s price is always forbidden)'); } },
  { key: 'rfqShowBudget', get label() { return L('2. RFQ’da müşteri bütçesi tedarikçiye gösterilir', '2. The customer budget is shown to the supplier in the RFQ'); } },
  { key: 'supplierQualitativeSummary', get label() { return L('3. Tedarikçiye puansız, nitel performans özeti taslağı hazırlanır (skor paylaşılmaz)', '3. A score-free, qualitative performance summary draft is prepared for the supplier (the score is not shared)'); } },
  { key: 'supplierPagePoweredBy', get label() { return L('4. Tedarikçi sayfasında "powered by" imzası (belgelerde platform logosu hiç olmaz)', '4. "Powered by" signature on the supplier page (the platform logo never appears on documents)'); } },
  { key: 'crisisSpendCapTry', get label() { return L('5. Kriz harcama tavanı (TL) — kriz vekili kendi Face ID’siyle onaylar', '5. Crisis spending cap (TRY) — the crisis delegate approves with their own Face ID'); } },
  { key: 'roomingChangeMode', get label() { return L('6. Rooming farkı otele: fark + güncel tam liste', '6. Rooming changes to the hotel: the diff + the current full list'); } },
  { key: 'postEventReportBusinessDays', get label() { return L('7. Etkinlik sonrası rapor süresi (iş günü)', '7. Post-event report deadline (business days)'); } },
  { key: 'participantMessagingDefault', get label() { return L('8. Katılımcıya doğrudan mesaj (proje bazında müşteri açtırır)', '8. Direct message to participants (the customer enables it per project)'); } },
  { key: 'participantPreferencesRequireConsent', get label() { return L('9. Katılımcı tercihleri projeler arası yalnız açık rızayla saklanır', '9. Participant preferences are kept across projects only with explicit consent'); } },
  { key: 'departedMailboxRetentionDays', get label() { return L('10. Ayrılanın kurumsal kutusu devralanın projelerine bağlı kalır (gün, yönetici onayıyla)', '10. A departed user’s corporate mailbox stays linked to the successor’s projects (days, with admin approval)'); } },
  { key: 'officeSupportRoleEnabled', get label() { return L('11. Ofis destek rolü', '11. Office support role'); }, later: true },
  { key: 'fieldAdvanceSelfViewOnly', get label() { return L('12. Saha yalnız kendi avans bakiyesini ve fişlerini görür', '12. Field staff see only their own advance balance and receipts'); }, later: true },
  { key: 'cashWeightedProfitSeparate', get label() { return L('13. Finansman maliyeti ayrı "nakit ağırlıklı kâr" göstergesi', '13. Financing cost shown as a separate "cash-weighted profit" indicator'); }, later: true },
  { key: 'billingModelRequiresApproval', get label() { return L('14. Faturalama modelini sistem önerir, finans / yönetici onaylar', '14. The system proposes the billing model; finance / admin approves'); } },
  { key: 'visaInsuranceTrackingOnly', get label() { return L('15. Vize / sigorta yalnız takip (poliçe satışı yok)', '15. Visa / insurance is tracking only (no policy sales)'); }, later: true },
  { key: 'leakScanGuaranteeDesignPartnersOnly', get label() { return L('16. "Kaçak taraması" garantisi yalnız tasarım ortaklarıyla', '16. "Leakage scan" guarantee only with design partners'); } },
  { key: 'departedAgencyReadOnlyDays', get label() { return L('17. Ayrılan acentaya salt okuma + dışa aktarım penceresi (gün)', '17. Read-only + export window for a departed agency (days)'); } },
];

export function ProductDecisionRules({ rules, setRules, changed, isAdmin }: Props) {
  const set = <K extends keyof TenantRules>(k: K, v: TenantRules[K]) => setRules({ ...rules, [k]: v });
  const cls = (k: keyof TenantRules) => (changed.includes(k) ? 'field--changed' : '');
  const toggle = (k: Bool, label: ReactNode, hint?: string) => (
    <label key={k} className={`row ${cls(k)}`}>
      <input type="checkbox" disabled={!isAdmin} checked={rules[k] === true} onChange={(e) => set(k, e.target.checked as never)} />
      <span>{label}{hint ? <><br /><span className="muted small">{hint}</span></> : null}</span>
    </label>
  );
  const number = (k: Num, label: string, hint?: string) => (
    <label key={k} className={`field ${cls(k)}`}>
      <span className="field__label">{label}</span>
      <input className="input" type="number" min={0} step="any" disabled={!isAdmin} value={rules[k] as number} onChange={(e) => set(k, Number(e.target.value) as never)} />
      {hint ? <span className="muted small">{hint}</span> : null}
    </label>
  );
  const select = <K extends 'participantMessagingDefault' | 'roomingChangeMode'>(k: K, label: string, opts: [TenantRules[K], string][]) => (
    <label key={k} className={`field ${cls(k)}`}>
      <span className="field__label">{label}</span>
      <select className="input select" disabled={!isAdmin} value={rules[k] as string} onChange={(e) => set(k, e.target.value as TenantRules[K])}>
        {opts.map(([v, l]) => <option key={v as string} value={v as string}>{l}</option>)}
      </select>
    </label>
  );
  const bonus = rules.bonusFormula;
  const qh = rules.quietHours;

  return (
    <Card title={L('Ürün kararları (v0.5)', 'Product decisions (v0.5)')}>
      <p className="muted small">{L('Ürün sahibinin kararları; temkinli varsayılanlarla gelir. Değiştirmek için ilgili başlığı açın.', 'The product owner’s decisions; they come with cautious defaults. Open the relevant heading to change them.')}</p>

      <details className="more">
        <summary>{L('Mesaj onayı ve nöbet', 'Message approval and on-call')}</summary>
        <div className="stack-sm">
          {number('quickApprovalEscalationMinutes', L('Kart kaç dakika bekleyince sıradaki kişiye geçsin? (0 = kapalı)', 'After how many minutes should a waiting card move to the next person? (0 = off)'), L('Nöbetçi → vekili → yönetici. Otomatik onay yok.', 'On-call → deputy → admin. No automatic approval.'))}
          {toggle('onCallAssignOutsideBusinessHours', L('Mesai dışında mesaj kartları nöbetçiye gitsin', 'Outside business hours, message cards go to the on-call person'))}
          {number('collectionReminderAfterDays', L('Vadesi kaç gün geçen fatura için ödeme hatırlatması hazırlansın? (0 = kapalı)', 'For invoices how many days overdue should a payment reminder be prepared? (0 = off)'))}
          {select('participantMessagingDefault', L('Katılımcıya doğrudan mesaj (varsayılan)', 'Direct message to participants (default)'), [['off', L('Kapalı', 'Off')], ['logistics', L('Yalnız lojistik', 'Logistics only')], ['on', L('Açık', 'On')]])}
        </div>
      </details>

      <details className="more">
        <summary>{L('Bildirimler', 'Notifications')}</summary>
        <div className="stack-sm">
          <label className={`row ${cls('quietHours')}`}>
            <input type="checkbox" disabled={!isAdmin} checked={qh.enabled} onChange={(e) => set('quietHours', { ...qh, enabled: e.target.checked })} />
            <span>{L('Sessiz saat (varsayılan kapalı: bildirimler her zaman gelir)', 'Quiet hours (off by default: notifications always arrive)')}<br /><span className="muted small">{L('Açıkken rutin özetler pencere bitince gelir; kritikler ve nöbetçi her zaman.', 'When on, routine summaries arrive after the window; critical ones and the on-call person always.')}</span></span>
          </label>
          {qh.enabled ? (
            <span className="row">
              <input aria-label={L('Sessiz saat başlangıcı', 'Quiet hours start')} className="input" type="time" disabled={!isAdmin} value={qh.start} onChange={(e) => set('quietHours', { ...qh, start: e.target.value })} />
              <input aria-label={L('Sessiz saat bitişi', 'Quiet hours end')} className="input" type="time" disabled={!isAdmin} value={qh.end} onChange={(e) => set('quietHours', { ...qh, end: e.target.value })} />
            </span>
          ) : null}
          {toggle('busyDelegationEnabled', L('Son tarihli kart yanıtsız kalırsa vekile yönlensin', 'Route to the deputy if a deadline card goes unanswered'), L('Önce onaylayana kritik bildirim gider; karar yine insanda.', 'The approver gets a critical notification first; the decision stays with a human.'))}
          {rules.busyDelegationEnabled ? (
            <div className="row-wrap">
              {number('busyDelegationWaitHours', L('Bekleme (saat)', 'Wait (hours)'))}
              {number('busyDelegationLeadHours', L('Son tarihe kalan (saat)', 'Time left to deadline (hours)'))}
            </div>
          ) : null}
        </div>
      </details>

      <details className="more">
        <summary>{L('Ekip ve performans', 'Team and performance')}</summary>
        <div className="stack-sm">
          <p className="muted small">{L('İsimli sıralamayı yalnız yönetici görür; çalışan yalnız kendi rakamlarını görür.', 'Only admins see the named ranking; employees see only their own figures.')}</p>
          {/* PRD v0.5 §20.9: bonus decisions live in the Prim panel (admin + accountant only); the estimated-bonus feature is hidden
              unless the platform enabled it for this agency (estimatedBonusFeatureAvailable). */}
          <p className="muted small">{L('Prim kuralı, pay oranları ve onay: ', 'Bonus rule, share rates and approval: ')}<a href="/prim">{L('Prim paneli', 'Bonus panel')}</a>{L(' (yalnız yönetici ve mali müşavir görür).', ' (visible to admins and the accountant only).')}</p>
          {rules.estimatedBonusFeatureAvailable ? toggle('showEstimatedBonus', L('Satışçı "Benim panom"da tahmini primini görsün', 'Sales staff see their estimated bonus on "My dashboard"'), L('Bilgi amaçlıdır; kesin prim finans onayıyla.', 'For information only; the final bonus is approved by finance.')) : null}
          {rules.estimatedBonusFeatureAvailable && rules.showEstimatedBonus ? (
            <div className="row-wrap">
              <label className={`field ${cls('bonusFormula')}`}>
                <span className="field__label">{L('Prim oranı (%)', 'Bonus rate (%)')}</span>
                <input className="input" type="number" min={0} step="0.5" disabled={!isAdmin} value={+(bonus.rate * 100).toFixed(2)} onChange={(e) => set('bonusFormula', { ...bonus, rate: Number(e.target.value) / 100 })} />
              </label>
              <label className={`field ${cls('bonusFormula')}`}>
                <span className="field__label">{L('Neyin üzerinden?', 'Based on what?')}</span>
                <select className="input select" disabled={!isAdmin} value={bonus.onlyCollected ? 'collected' : bonus.basis} onChange={(e) => set('bonusFormula', e.target.value === 'collected' ? { basis: 'realized_profit', rate: bonus.rate, onlyCollected: true } : { basis: e.target.value as 'realized_profit' | 'planned_profit', rate: bonus.rate, onlyCollected: false })}>
                  <option value="collected">{L('Tahsil edilmiş projelerin kârı', 'Profit of collected projects')}</option>
                  <option value="realized_profit">{L('Gerçekleşen kâr', 'Realised profit')}</option>
                  <option value="planned_profit">{L('Planlanan kâr', 'Planned profit')}</option>
                </select>
              </label>
            </div>
          ) : null}
          {toggle('requireBackupContact', L('Her müşteride yedek irtibat iste', 'Require a backup contact for every customer'))}
        </div>
      </details>

      <details className="more">
        <summary>{L('Hesaplar, saha ve ses', 'Accounts, field and voice')}</summary>
        <div className="stack-sm">
          <label className={`field ${cls('corporateMailDomains')}`}>
            <span className="field__label">{L('Kurumsal e-posta alan adları (virgülle)', 'Corporate email domains (comma-separated)')}</span>
            <input className="input" disabled={!isAdmin} placeholder={L('boş = giriş adresinin alan adı', 'empty = the login address’s domain')} value={rules.corporateMailDomains.join(', ')}
              onChange={(e) => set('corporateMailDomains', e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))} />
            <span className="muted small">{L('Kişisel hesap (gmail vb.) yalnız kişi bazında yönetici istisnasıyla. Kişisel WhatsApp okunmaz; "Projeye ilet" kullanılır.', 'Personal accounts (gmail etc.) only per person with an admin exception. Personal WhatsApp is not read; use "Forward to project".')}</span>
          </label>
          {toggle('fieldPackEnabled', L('Saha ekibi günün paketini çevrimdışı için indirebilsin', 'Let the field team download the day’s pack for offline use'), L('Ad, oda, transfer grubu ve telefon; cihazda şifreli; uzaktan iptal edilir.', 'Name, room, transfer group and phone; encrypted on the device; revocable remotely.'))}
          {rules.fieldPackEnabled ? (
            <>
              {toggle('fieldPackIncludePhone', L('Pakette telefon da olsun (kriz yoklaması için)', 'Include the phone number in the pack (for crisis roll-call)'))}
              {number('fieldPackValidHours', L('Paket kaç saat geçerli? (gün başından)', 'How many hours is the pack valid? (from the start of the day)'))}
            </>
          ) : null}
          {toggle('voiceFeaturesEnabled', L('Sesle yazma / sesli not açık', 'Voice typing / voice notes enabled'), L('Tarayıcı sesi üçüncü taraf hizmete gönderebilir; açmadan önce ekibe bildirin.', 'The browser may send audio to a third-party service; tell the team before enabling.'))}
        </div>
      </details>

      <details className="more">
        <summary>{L('Panelin temkinli varsayılanları (17 madde)', 'The panel’s cautious defaults (17 items)')}</summary>
        <div className="stack-sm">
          {PANEL_DEFAULTS.map(({ key, label, later }) => {
            const v = rules[key];
            const hint = later ? L('v0.6 ile gelecek işin varsayılanı', 'Default for a feature arriving in v0.6') : undefined;
            if (key === 'participantMessagingDefault') return <p key={key} className="muted small">{label}: {L('yukarıda "Mesaj onayı ve nöbet" altında.', 'see "Message approval and on-call" above.')}</p>;
            if (key === 'roomingChangeMode') return select('roomingChangeMode', label, [['diff_and_full', L('Fark + güncel tam liste', 'Diff + current full list')], ['diff_only', L('Yalnız fark', 'Diff only')], ['full_only', L('Yalnız tam liste', 'Full list only')]]);
            if (typeof v === 'boolean') return toggle(key as Bool, label, hint);
            if (typeof v === 'number') return number(key as Num, label, hint);
            return null;
          })}
        </div>
      </details>
      <details className="more">
        <summary>{L('Kapsam, takvim ve giriş (v0.5)', 'Scope, calendar and login (v0.5)')}</summary>
        <div className="stack-sm">
          <label className={`field ${cls('iataStatus')}`}>
            <span className="field__label">{L('IATA\'nız var mı?', 'Do you hold IATA accreditation?')}</span>
            <select className="input select" disabled={!isAdmin} value={rules.iataStatus} onChange={(e) => set('iataStatus', e.target.value as TenantRules['iataStatus'])}>
              <option value="unknown">{L('Henüz seçilmedi', 'Not chosen yet')}</option>
              <option value="non_iata">{L('Hayır — biletleri IATA\'lı iş ortağından alıyoruz', 'No — we buy tickets through an IATA partner')}</option>
              <option value="iata">{L('Evet — IATA\'lıyız (sistemden bilet kesimi Faz 3)', 'Yes — we are IATA accredited (ticketing from the system in Phase 3)')}</option>
            </select>
          </label>
          {toggle('autoTurkishHolidays', L('Türkiye resmi tatilleri her yıl otomatik takvime girsin', 'Add Turkish public holidays to the calendar automatically every year'), L('Arife ve 28 Ekim öğleden sonra yarım gün. Ek gün: mesai saatleri → tatiller.', 'Half day on the eve of holidays and the afternoon of 28 October. Extra days: business hours → holidays.'))}
          {rules.autoTurkishHolidays ? <HolidayList /> : null}
          {number('postEventSurveyDelayDays', L('Teşekkür + anket kartı: etkinlik bitişinden kaç gün sonra', 'Thank-you + survey card: how many days after the event ends'), L('Kart onayınızla gider; 0 = kapalı.', 'The card is sent with your approval; 0 = off.'))}
          {number('recurringEventReminderMonths', L('Tekrar eden etkinlik: sonraki dönemden kaç ay önce hatırlatılsın', 'Recurring event: how many months before the next period to remind'))}
          <label className={`field ${cls('kvkkNoticeUrl')}`}>
            <span className="field__label">{L('KVKK aydınlatma metni linki', 'KVKK privacy notice link')}</span>
            <input className="input" type="url" inputMode="url" placeholder="https://acentaniz.com/kvkk-aydinlatma" disabled={!isAdmin}
              value={rules.kvkkNoticeUrl ?? ''} onChange={(e) => set('kvkkNoticeUrl', e.target.value.trim())} />
            <span className="muted small">{L('Rooming formu, müşteri teklif sayfası, tedarikçi portalı ve anket sayfasının altında gösterilir. Boşsa "Aydınlatma metni talep üzerine iletilir" yazar. Metni avukatınız onaylamalı.', 'Shown at the bottom of the rooming form, customer quote page, supplier portal and survey page. If empty it says "The privacy notice is provided on request". Your lawyer should approve the text.')}</span>
          </label>
          {toggle('passwordLoginEnabled', L('E-posta + şifre ile giriş açık', 'Email + password login enabled'), L('Kapalıyken çalışanlar Google / Microsoft hesabıyla girer; yönetici şifreyle girebilir.', 'When off, staff sign in with a Google / Microsoft account; admins can still use a password.'))}
          <label className={`row ${cls('ssoProviders')}`}>
            <input type="checkbox" disabled={!isAdmin} checked={rules.ssoProviders.includes('google')} onChange={(e) => set('ssoProviders', e.target.checked ? [...new Set([...rules.ssoProviders, 'google'])] : rules.ssoProviders.filter((x) => x !== 'google'))} />
            <span>{L('Google hesabıyla giriş', 'Sign in with Google')}</span>
          </label>
          <label className={`row ${cls('ssoProviders')}`}>
            <input type="checkbox" disabled={!isAdmin} checked={rules.ssoProviders.includes('microsoft')} onChange={(e) => set('ssoProviders', e.target.checked ? [...new Set([...rules.ssoProviders, 'microsoft'])] : rules.ssoProviders.filter((x) => x !== 'microsoft'))} />
            <span>{L('Microsoft hesabıyla giriş', 'Sign in with Microsoft')}</span>
          </label>
        </div>
      </details>
    </Card>
  );
}

/** This year's official holidays (Diyanet table / computed / agency days). */
function HolidayList() {
  const res = useApi(() => v05bApi.holidays(), []);
  if (!res.data) return null;
  return (
    <details>
      <summary className="small">{L(`${res.data.year} resmi tatilleri (${res.data.items.length})`, `${res.data.year} public holidays (${res.data.items.length})`)}</summary>
      <ul className="plain-list small">
        {res.data.items.map((h) => (
          <li key={h.date}>{date(h.date)} · {h.name}{h.halfDay ? L(` (mesai ${res.data!.halfDayEnd}'e kadar)`, ` (working until ${res.data!.halfDayEnd})`) : ''}{h.source === 'computed' ? <Pill tone="warning">{L('Hesaplanan — kontrol edin', 'Computed — please verify')}</Pill> : null}</li>
        ))}
      </ul>
    </details>
  );
}

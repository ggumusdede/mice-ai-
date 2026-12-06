// PRD v0.5 "kurallar B" (§20.9 prim, §20.10 etkinlik sonrası, §20.11 kapsam / program / tatiller, §20.13 güvenlik) — additive
// contract. Rules are merged into TenantRules (rules.ts) so every threshold lives in the `rules` table (ana çatı 8).
import type { Currency } from './enums.js';
import type { ID, ISODate, ISODateTime } from './models.js';

// ================================================================== rules (DEFAULT_RULES part B)
/** §20.11 yurt dışı hizmet vergilendirmesi — mali müşavirden alınacak kurallar. Varsayılanlar YALNIZ taslaktır
 *  [Doğrulanmalı — mali müşavir]; sistem bunlarla fatura kesmez, yalnız kalemde / tedarikçide bilgi notu gösterir. */
export interface ForeignServiceTaxRule {
  key: string;
  label: string;
  /** empty = every service kind */
  serviceKinds: string[];
  /** where the service is performed: 'abroad' (etkinlik yurt dışında) | 'domestic' | 'any' */
  servicePlace: 'abroad' | 'domestic' | 'any';
  /** supplier residence: 'foreign' | 'domestic' | 'any' */
  supplier: 'foreign' | 'domestic' | 'any';
  /** KDV treatment shown to the team */
  vatTreatment: 'standard' | 'not_applicable' | 'reverse_charge' | 'exempt' | 'ask_accountant';
  /** stopaj / withholding may apply (bilgi) */
  withholding: boolean;
  note: string;
  /** false until the agency's accountant confirmed the rule (UI shows "Doğrulanmalı") */
  verified: boolean;
}

export type IataStatus = 'unknown' | 'non_iata' | 'iata';

export interface V05BRules {
  /** §20.9 / §23-4: S-11 "tahmini prim" özelliği bu acentada KAPALI ve GİZLİ. SaaS'ta başka acentaya platform açar (true →
   *  Kurallar'da showEstimatedBonus görünür). false iken showEstimatedBonus true olsa bile kimse tahmini prim görmez. */
  estimatedBonusFeatureAvailable: boolean;
  /** §20.10: teşekkür + 3 soruluk anket kartı etkinlik bitişinden N gün sonra (hızlı onay kartı; otomatik gönderim yok). 0 = kapalı. */
  postEventSurveyDelayDays: number;
  /** §20.10: tekrar eden etkinlikte bir sonraki dönemden N ay önce ekibe görev + müşteriye taslak (hızlı onay). */
  recurringEventReminderMonths: number;
  /** §20.10: etkinlik özet raporunda en fazla kaç fotoğraf yer alır (rapor şişmesin). */
  eventReportMaxPhotos: number;
  /** §20.11 yurt dışı hizmet vergilendirmesi (taslak, mali müşavir doğrular). */
  foreignServiceTaxRules: ForeignServiceTaxRule[];
  /** §20.11 kurulum sorusu "IATA'nız var mı?" — unknown (sorulmadı) | non_iata (bilet IATA'lı iş ortağından tedarikçi kalemi) |
   *  iata (GDS / NDC bilet kesimi Faz 3; şimdilik yine tedarikçi kalemi). */
  iataStatus: IataStatus;
  /** §20.11: Türkiye resmi tatilleri + arife yarım günleri her yıl otomatik takvime girer (yönetici ek gün ekleyebilir: holidays). */
  autoTurkishHolidays: boolean;
  /** arife / 28 Ekim yarım gününde mesai bu saatte biter (resmi: 13:00). */
  halfDayEnd: string;
  /** §20.13 SSO: açık sağlayıcılar (google, microsoft). Boş liste = SSO kapalı. */
  ssoProviders: string[];
  /** §20.13: e-posta + şifre ile giriş acenta kuralıyla açık kalır (vars. açık). Kapalıyken yönetici yine şifreyle girebilir
   *  (IdP kesintisinde kilitlenmemek için) [Ürün kararı]. */
  passwordLoginEnabled: boolean;
  /** KVKK aydınlatma metni linki (pilot, docs/15 §9 #9): rooming formu, müşteri teklif sayfası, tedarikçi portalı ve anket
   *  sayfasında gösterilir. Boş → "Aydınlatma metni talep üzerine iletilir". Metni avukat onaylar [Doğrulanmalı]. */
  kvkkNoticeUrl: string;
}

export const V05B_DEFAULT_RULES: V05BRules = {
  estimatedBonusFeatureAvailable: false,
  postEventSurveyDelayDays: 1,
  recurringEventReminderMonths: 4,
  eventReportMaxPhotos: 12,
  foreignServiceTaxRules: [
    {
      key: 'abroad_foreign_supplier', label: 'Yurt dışında verilen hizmet — yabancı tedarikçi', serviceKinds: [], servicePlace: 'abroad', supplier: 'foreign',
      vatTreatment: 'not_applicable', withholding: false, verified: false,
      note: 'Hizmet yurt dışında ifa edilip orada yararlanılıyorsa Türkiye KDV\'si doğmaz (KDVK md. 6) — yabancı fatura KDV\'siz kaydedilir. [Doğrulanmalı — mali müşavir]',
    },
    {
      key: 'domestic_foreign_supplier', label: 'Türkiye\'de yararlanılan hizmet — yabancı tedarikçi', serviceKinds: [], servicePlace: 'domestic', supplier: 'foreign',
      vatTreatment: 'reverse_charge', withholding: true, verified: false,
      note: 'Yabancı firmadan Türkiye\'de yararlanılan hizmet: sorumlu sıfatıyla KDV (2 No.lu beyanname) ve olası stopaj. [Doğrulanmalı — mali müşavir]',
    },
    {
      key: 'abroad_customer_package', label: 'Yurt dışı etkinlik — müşteriye satış faturası', serviceKinds: [], servicePlace: 'abroad', supplier: 'any',
      vatTreatment: 'ask_accountant', withholding: false, verified: false,
      note: 'Yurt dışı paket / organizasyon satışında KDV matrahı (tamamı mı, acenta komisyonu mu) ve istisna şartları mali müşavirden alınacak. [Doğrulanmalı — mali müşavir]',
    },
  ],
  iataStatus: 'unknown',
  autoTurkishHolidays: true,
  halfDayEnd: '13:00',
  ssoProviders: ['google', 'microsoft'],
  passwordLoginEnabled: true,
  kvkkNoticeUrl: '',
};

// ================================================================== §20.9 prim paneli
/** Only the admin (agency owner) and the read-only accountant ever receive these types (API 403 + DB policy otherwise). */
export interface BonusRule {
  id: ID;
  name: string;
  /** share of the base paid as the bonus pool (0.1 = %10) */
  rate: number;
  basis: 'collected_realized_profit';
  /** projects below this collected profit get no bonus (project base currency) */
  minProjectProfit: number;
  active: boolean;
  note: string | null;
  createdAt: ISODateTime;
}

export interface BonusShare { userId: ID; fullName: string; sharePct: number; setAt: ISODateTime; setByName: string | null }

export interface BonusAward {
  id: ID;
  projectId: ID;
  userId: ID;
  fullName: string;
  decision: 'approved' | 'declined';
  baseAmount: number;
  currency: Currency;
  sharePct: number;
  rate: number;
  amount: number;
  collectedRatio: number;
  note: string | null;
  decidedByName: string | null;
  decidedAt: ISODateTime;
}

export interface BonusLine {
  userId: ID;
  fullName: string;
  sharePct: number;
  /** computed entitlement (0 while nothing is collected) */
  amount: number;
  award: BonusAward | null;
}

export interface BonusProjectRow {
  projectId: ID;
  code: string;
  title: string | null;
  outcome: string;
  currency: Currency;
  /** realized profit at actual rates (project base currency); null = no movements yet */
  realizedProfit: number | null;
  /** collected customer amount ÷ invoiced customer amount (0..1) */
  collectedRatio: number;
  /** base of the bonus = realized profit × collected ratio (never negative) */
  base: number;
  sharesTotal: number;
  lines: BonusLine[];
  /** why nothing can be approved yet (no shares / nothing collected / below minimum …) */
  blockers: string[];
}

export interface BonusPanel {
  rule: BonusRule | null;
  rules: BonusRule[];
  projects: BonusProjectRow[];
  /** viewer can change anything (admin) — false for the accountant */
  canEdit: boolean;
}

// ================================================================== §20.10 etkinlik sonrası
/** Customer-facing spend summary — budget vs realised SALES only. Built by a whitelist serializer
 *  (apps/api customerSpendSummary): purchase cost, profit, margin, markup never leave the server. */
export interface CustomerSpendSummary {
  projectCode: string;
  title: string | null;
  currency: Currency;
  budget: number | null;
  budgetCurrency: Currency | null;
  plannedSale: number | null;
  realizedSale: number | null;
  differenceToBudget: number | null;
  lines: { label: string; plannedSale: number | null; realizedSale: number | null }[];
  extras: { label: string; amount: number }[];
  generatedAt: ISODateTime;
}
/** Every key the spend summary may contain (a test fails when anything else — cost / profit / margin — appears). */
export const CUSTOMER_SPEND_SUMMARY_KEYS = [
  'projectCode', 'title', 'currency', 'budget', 'budgetCurrency', 'plannedSale', 'realizedSale', 'differenceToBudget', 'lines', 'extras', 'generatedAt',
  'label', 'amount',
] as const;

export interface EventReport {
  id: ID;
  projectId: ID;
  version: number;
  status: 'draft' | 'approved' | 'superseded';
  summary: string;
  aiGenerated: boolean;
  content: {
    checkIns: { expected: number; checkedIn: number };
    photos: { id: ID; caption: string | null; uploadedAt: ISODateTime }[];
    programme: { day: ISODate; start: string; end: string; title: string; room: string | null }[];
    issues: number;
  };
  approvedByName: string | null;
  approvedAt: ISODateTime | null;
  createdAt: ISODateTime;
}

export interface EventPhoto { id: ID; projectId: ID; caption: string | null; mimeType: string; size: number; uploadedByName: string | null; uploadedAt: ISODateTime }

export interface PostEventStatus {
  endDate: ISODate | null;
  /** thank-you + survey card due date (end + postEventSurveyDelayDays) */
  thanksDueOn: ISODate | null;
  thanksCardCreatedAt: ISODateTime | null;
  recurring: boolean;
  recurrenceMonths: number | null;
  nextPeriodStart: ISODate | null;
  reminderDueOn: ISODate | null;
  reminderCreatedFor: ISODate | null;
  checkIns: { expected: number; checkedIn: number };
  photos: number;
  report: EventReport | null;
}

// ================================================================== §20.11 program
export type ProgramPersonRole = 'speaker' | 'moderator' | 'host' | 'other';
export interface ProgramPerson {
  id: ID;
  projectId: ID;
  fullName: string;
  role: ProgramPersonRole;
  organisation: string | null;
  title: string | null;
  travelItemId: ID | null;
  accommodationItemId: ID | null;
  status: 'active' | 'cancelled';
}
export interface ProgramSession {
  id: ID;
  projectId: ID;
  day: ISODate;
  start: string;
  end: string;
  title: string;
  room: string | null;
  description: string | null;
  personIds: ID[];
  status: 'active' | 'cancelled';
  /** (additive, v0.5-C §20.11) day/start/end are EVENT-LOCAL wall times; when the event zone differs from the agency zone this is the
   *  same slot on the agency clock (dayShift −1 / 0 / +1). */
  agencyTime?: { day: ISODate; start: string; end: string; dayShift: number } | null;
}
export interface ProgramView { sessions: ProgramSession[]; people: ProgramPerson[]; warnings: { code: string; message: string; sessionId?: ID; personId?: ID }[];
  /** (additive, v0.5-C) the event's local zone (session times are in it) and the agency zone */
  eventTimezone?: string; agencyTimezone?: string; timeDifference?: string | null }

// ================================================================== §20.11 resmi tatiller
export interface PublicHoliday {
  date: ISODate;
  name: string;
  /** arife / 28 Ekim: work ends at halfDayEnd */
  halfDay: boolean;
  /** 'fixed' (kanun), 'table' (Diyanet takvimi, sistemde tutulan tablo), 'computed' (Ümmü'l-Kura hesabı — yönetici doğrulamalı), 'agency' (yönetici ekledi) */
  source: 'fixed' | 'table' | 'computed' | 'agency';
}

// ================================================================== §20.13 SSO + mali müşavir
export type SsoProvider = 'google' | 'microsoft';
export interface SsoConfigView { providers: { provider: SsoProvider; enabled: boolean }[]; passwordLogin: true }

/** What the read-only accountant ("mali müşavir / dış finans") may open — shown on its start page. The server-side allowlist
 *  (apps/api/src/services/accountant.ts) is the enforcing copy. */
export const ACCOUNTANT_SCOPE_LABELS = ['Finans kayıtları ve banka hareketleri', 'Projelerin finans özeti ve gerçekleşen kur', 'Prim paneli (salt okuma)', 'Kurlar'] as const;

// PRD v0.5 "kurallar B" — typed client (packages/shared/src/v05b.ts): prim, etkinlik sonrası, program, kapsam, SSO.
import type {
  BonusAward, BonusPanel, BonusRule, BonusShare, CustomerSpendSummary, EventPhoto, EventReport, ForeignServiceTaxRule, IataStatus, List, LoginResponse,
  PostEventStatus, ProgramView, PublicHoliday,
} from '@mice/shared';
import { API_BASE, request } from './client';

const enc = encodeURIComponent;
const items = async <T>(p: Promise<List<T>>) => (await p).items;

export interface ScopeView {
  eventCountry: string;
  outbound: boolean;
  taxNotes: { supplierId: string | null; supplierName: string | null; country: string; kind: string; rule: ForeignServiceTaxRule }[];
  ticketFlow: { mode: string; title: string; note: string };
  iataStatus: IataStatus;
  /** (v0.5-C) the event's local zone, its source and the difference to İstanbul / the agency ("+2 sa") */
  eventTimezone?: string;
  eventTimezoneSource?: 'project' | 'country' | 'fallback';
  agencyTimezone?: string;
  timeDifference?: string | null;
}

export const v05bApi = {
  bonusPanel: () => request<BonusPanel>('GET', '/bonus/panel'),
  bonusPeople: () => items(request<List<{ id: string; fullName: string; role: string }>>('GET', '/bonus/people')),
  createBonusRule: (b: { name: string; rate: number; minProjectProfit?: number; note?: string }) => request<BonusRule>('POST', '/bonus/rules', b),
  setShares: (projectId: string, shares: { userId: string; sharePct: number }[], reason?: string) =>
    items(request<List<BonusShare>>('POST', `/bonus/projects/${enc(projectId)}/shares`, { shares, reason })),
  decideBonus: (b: { projectId: string; userId: string; decision: 'approved' | 'declined'; note?: string; biometric?: unknown }) => request<BonusAward>('POST', '/bonus/decide', b),

  postEvent: (id: string) => request<PostEventStatus>('GET', `/projects/${enc(id)}/post-event`),
  setRecurring: (id: string, recurring: boolean, recurrenceMonths?: number) => request<PostEventStatus>('PATCH', `/projects/${enc(id)}/recurring`, { recurring, recurrenceMonths }),
  spendSummary: (id: string) => request<CustomerSpendSummary>('GET', `/projects/${enc(id)}/spend-summary`),
  spendSummaryDraft: (id: string) => request<{ draftId: string; decisionId: string }>('POST', `/projects/${enc(id)}/spend-summary/draft`, {}),
  photos: (id: string) => items(request<List<EventPhoto>>('GET', `/projects/${enc(id)}/photos`)),
  uploadPhoto: (id: string, file: File, caption?: string) => {
    const fd = new FormData();
    if (caption) fd.append('caption', caption);
    fd.append('file', file, file.name);
    return request<EventPhoto>('POST', `/projects/${enc(id)}/photos`, fd);
  },
  checkIn: (guestId: string, checkedIn: boolean) => request<{ guestId: string; checkedInAt: string | null }>('POST', `/guests/${enc(guestId)}/check-in`, { checkedIn }),
  generateReport: (id: string) => request<EventReport>('POST', `/projects/${enc(id)}/event-report`, {}),
  approveReport: (reportId: string, summary?: string) => request<EventReport>('POST', `/event-reports/${enc(reportId)}/approve`, { summary }),

  program: (id: string) => request<ProgramView>('GET', `/projects/${enc(id)}/program`),
  addSession: (id: string, b: { day: string; start: string; end: string; title: string; room?: string; description?: string; personIds?: string[] }) =>
    request<ProgramView>('POST', `/projects/${enc(id)}/program/sessions`, b),
  patchSession: (sid: string, b: Record<string, unknown>) => request<ProgramView>('PATCH', `/program/sessions/${enc(sid)}`, b),
  addPerson: (id: string, b: { fullName: string; role?: string; organisation?: string; travelItemId?: string | null; accommodationItemId?: string | null }) =>
    request<ProgramView>('POST', `/projects/${enc(id)}/program/people`, b),
  patchPerson: (pid: string, b: Record<string, unknown>) => request<ProgramView>('PATCH', `/program/people/${enc(pid)}`, b),

  scope: (id: string) => request<ScopeView>('GET', `/projects/${enc(id)}/scope`),
  setEventCountry: (id: string, eventCountry: string) => request<{ eventCountry: string; outbound: boolean }>('PATCH', `/projects/${enc(id)}/scope`, { eventCountry }),
  holidays: (year?: number) => request<{ year: number; auto: boolean; halfDayEnd: string; items: PublicHoliday[] }>('GET', '/calendar/holidays', undefined, { query: year ? { year } : undefined }),

  ssoProviders: () => items(request<List<{ provider: 'google' | 'microsoft'; enabled: boolean }>>('GET', '/auth/sso/providers', undefined, { auth: false })),
  ssoExchange: (code: string, verifier: string) => request<LoginResponse>('POST', '/auth/sso/exchange', { code, verifier }, { auth: false }),
};

// ---------------------------------------------------------------- SSO (PKCE between the app and our API)
const VERIFIER_KEY = 'mice.sso.verifier';
const b64url = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Starts "Google / Microsoft ile giriş": keeps the verifier in sessionStorage, sends the browser to the API (→ IdP). */
export async function startSso(provider: 'google' | 'microsoft'): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  try { sessionStorage.setItem(VERIFIER_KEY, verifier); } catch { /* private mode: the exchange then fails with a clear message */ }
  window.location.assign(`${API_BASE}/auth/sso/${provider}/start?client=web&challenge=${challenge}`);
}
export function takeSsoVerifier(): string | null {
  try {
    const v = sessionStorage.getItem(VERIFIER_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    return v;
  } catch {
    return null;
  }
}

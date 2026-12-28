// Pilot onboarding (docs/15 §9): staff invites / first-admin setup link, password policy, KVKK aydınlatma metni link,
// worker heartbeat. Additive HTTP contract.
import type { AuthorityLevel, Language, Role } from './enums.js';
import type { ISODateTime, User } from './models.js';

/** A staff invite / setup link is valid this long (single use; only its SHA-256 is stored). */
export const INVITE_TTL_HOURS = 72;

/** POST /api/users (admin only): invite a team member — the admin's click IS the human approval; the e-mail leaves from the
 *  admin's own address (never autonomous). */
export interface InviteUserInput {
  fullName: string;
  email: string;
  role: Role;
  authorityLevel?: AuthorityLevel;
  canSign?: boolean;
  languages?: Language[];
}
export interface InviteUserResponse {
  user: User;
  /** the one-time link (returned once; the stored copy is hashed) — the admin may also hand it over in person */
  inviteLink: string;
  expiresAt: ISODateTime;
  /** the invite e-mail was handed to the e-mail provider from the admin's address */
  emailSent: boolean;
}

/** GET /api/public/invite/:token */
export interface InviteView {
  email: string;
  fullName: string;
  agencyName: string;
  role: Role;
  expiresAt: ISODateTime;
  /** first admin of a new agency (bootstrap) vs. a team invite */
  purpose: 'invite' | 'bootstrap';
  /** SSO providers the agency allows — the invitee may accept by signing in with the same e-mail address */
  ssoProviders: string[];
  passwordLoginEnabled: boolean;
}

/** POST /api/public/invite/:token/accept { password } → session (then the app asks for Face ID / device key enrolment) */
export interface InviteAcceptResponse {
  token: string;
  user: User;
}

export const PASSWORD_MIN_LENGTH = 10;
const COMMON = ['password', 'parola', 'sifre', 'şifre', '123456', 'qwerty', 'demo1234', 'admin', 'welcome', 'letmein'];

/** Password strength (pure, shared by API and web). null = acceptable, else a Turkish reason. */
export function passwordProblem(pw: string, email?: string | null): string | null {
  if (pw.length < PASSWORD_MIN_LENGTH) return `Şifre en az ${PASSWORD_MIN_LENGTH} karakter olmalı`;
  if (pw.length > 500) return 'Şifre çok uzun';
  if (!/\p{L}/u.test(pw) || !/\d/.test(pw)) return 'Şifre en az bir harf ve bir rakam içermeli';
  if (new Set(pw).size < 5) return 'Şifre çok tekrarlı';
  const lower = pw.toLocaleLowerCase('tr-TR');
  if (COMMON.some((c) => lower.includes(c))) return 'Şifre çok yaygın bir ifade içeriyor';
  const local = email?.split('@')[0]?.toLocaleLowerCase('tr-TR');
  if (local && local.length >= 3 && lower.includes(local)) return 'Şifre e-posta adınızı içermemeli';
  return null;
}

/** GET /api/public/kvkk-notice/:kind/:token — the agency's KVKK aydınlatma metni link (rule kvkkNoticeUrl). */
export interface KvkkNoticeView {
  url: string | null;
  agencyName: string;
}
/** Shown when the agency has not set a link yet. */
export const KVKK_NOTICE_FALLBACK_TEXT = 'Aydınlatma metni talep üzerine iletilir';

/** kvkkNoticeUrl rule: empty, or an absolute https:// URL (http:// only for localhost in development). */
export function isValidKvkkNoticeUrl(v: string): boolean {
  if (v === '') return true;
  if (v.length > 500) return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
  } catch {
    return false;
  }
}

/** /api/ready → worker block (docker healthcheck of the worker uses `worker --health`). */
export interface WorkerHeartbeat {
  lastRunAt: ISODateTime | null;
  ageSeconds: number | null;
  stale: boolean;
  instance: string | null;
}

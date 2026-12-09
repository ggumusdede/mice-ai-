import { L } from '../i18n/lang';
import { getLocale } from '../i18n/lang';
// Saha paneli (§7 Adım 6): "Bugünkü projeler" = event dates include today; "Yaklaşan" = starts within the next 7 days.
import type { Project } from '@mice/shared';

type Dated = Pick<Project, 'startDate' | 'endDate'>;

/** The event dates (start…end, inclusive) include `today` (YYYY-MM-DD). */
export function isToday(p: Dated, today: string): boolean {
  if (!p.startDate) return false;
  const end = p.endDate ?? p.startDate;
  return p.startDate <= today && today <= end;
}

export function addDaysISO(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Starts tomorrow … today + `days` (and is not running today). */
export function isUpcoming(p: Dated, today: string, days = 7): boolean {
  if (!p.startDate || isToday(p, today)) return false;
  return p.startDate > today && p.startDate <= addDaysISO(today, days);
}

/** v0.5-C §20.11: "today" of a project is the EVENT's local date (Dubai starts its day an hour before İstanbul, New York 8 hours
 *  later). Without a zone (older API) the device date is used. */
export function eventLocalToday(p: Pick<Project, 'eventTimezone'>, now: Date = new Date()): string {
  const tz = p.eventTimezone;
  if (!tz) return localISO(now);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const g = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch {
    return localISO(now);
  }
}
function localISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "14:30" wall time of an instant in `tz` (null tz → device). */
export function wallTimeIn(iso: string, tz?: string | null): string {
  try {
    return new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  }
}

/** Event-local time, plus the office time when the zones differ: "15:00 (ofis 16:00)". */
export function dualTime(iso: string, eventTz?: string | null, officeTz = 'Europe/Istanbul'): string {
  const local = wallTimeIn(iso, eventTz ?? officeTz);
  if (!eventTz || eventTz === officeTz) return local;
  const office = wallTimeIn(iso, officeTz);
  return office === local ? local : `${local} (${L('ofis', 'office')} ${office})`;
}

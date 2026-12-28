// v0.5-C §20.11: field panel "today" and task times follow the event's local time zone (office time shown next to it).
import { describe, expect, it } from 'vitest';
import { dualTime, eventLocalToday, isToday } from '../fieldDates';

describe('event local time (saha paneli)', () => {
  const at = new Date('2027-03-11T21:30:00Z'); // 00:30 İstanbul (12 Mar) · 16:30 New York (11 Mar)
  it('"today" is the event-local date', () => {
    expect(eventLocalToday({ eventTimezone: 'Europe/Istanbul' }, at)).toBe('2027-03-12');
    expect(eventLocalToday({ eventTimezone: 'America/New_York' }, at)).toBe('2027-03-11');
    expect(eventLocalToday({ eventTimezone: 'Bad/Zone' }, at)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const ny = { startDate: '2027-03-10', endDate: '2027-03-11', eventTimezone: 'America/New_York' };
    expect(isToday(ny, eventLocalToday(ny, at))).toBe(true); // still running in New York
    expect(isToday(ny, eventLocalToday({ eventTimezone: 'Europe/Istanbul' }, at))).toBe(false); // over in İstanbul
  });
  it('dual clock: event time first, office time in brackets only when different', () => {
    const iso = '2027-03-12T06:00:00Z';
    expect(dualTime(iso, 'Asia/Dubai', 'Europe/Istanbul')).toBe('10:00 (ofis 09:00)');
    expect(dualTime(iso, 'Europe/Istanbul', 'Europe/Istanbul')).toBe('09:00');
    expect(dualTime(iso, null, 'Europe/Istanbul')).toBe('09:00');
  });
});

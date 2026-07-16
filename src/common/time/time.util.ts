import { fromZonedTime, toZonedTime, format as formatTz } from 'date-fns-tz';
import { addMinutes, addDays, addWeeks, addMonths, parseISO } from 'date-fns';

/**
 * Time helpers. INVARIANT: everything crossing the module boundary in UTC is a
 * `Date`. Wall-clock strings ("HH:mm") are always interpreted relative to an
 * explicit IANA timezone. Never construct local Dates from wall-clock parts
 * without a timezone — that is the classic source of DST/offset bugs.
 */

/** Parse "HH:mm" into { hours, minutes }. Throws on malformed input. */
export function parseHhMm(value: string): { hours: number; minutes: number } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) throw new Error(`Invalid time "${value}", expected HH:mm`);
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Time out of range: "${value}"`);
  }
  return { hours, minutes };
}

/** Minutes since midnight for an "HH:mm" string. */
export function hhMmToMinutes(value: string): number {
  const { hours, minutes } = parseHhMm(value);
  return hours * 60 + minutes;
}

/** Format a UTC Date as "yyyy-MM-dd" in the given timezone. */
export function isoDateInZone(utc: Date, timezone: string): string {
  return formatTz(toZonedTime(utc, timezone), 'yyyy-MM-dd', { timeZone: timezone });
}

/**
 * Given a calendar date ("yyyy-MM-dd") and a wall-clock "HH:mm" in `timezone`,
 * return the corresponding absolute UTC instant. Correctly handles DST: e.g.
 * 02:30 on a spring-forward day, or ambiguous fall-back times, are resolved by
 * date-fns-tz using the zone's rules.
 */
export function zonedWallClockToUtc(dateIso: string, hhmm: string, timezone: string): Date {
  const { hours, minutes } = parseHhMm(hhmm);
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  // Build a "naive" local timestamp and let fromZonedTime attach the offset.
  return fromZonedTime(`${dateIso}T${hh}:${mm}:00`, timezone);
}

/** Day of week (0=Sun..6=Sat) for a calendar date, evaluated in `timezone`. */
export function dayOfWeekInZone(dateIso: string, timezone: string): number {
  // Noon avoids any DST edge landing on midnight.
  const utc = zonedWallClockToUtc(dateIso, '12:00', timezone);
  const zoned = toZonedTime(utc, timezone);
  return zoned.getDay();
}

/** Render a UTC instant as an ISO-8601 string with the location's offset. */
export function formatInZone(utc: Date, timezone: string): string {
  return formatTz(toZonedTime(utc, timezone), "yyyy-MM-dd'T'HH:mm:ssXXX", { timeZone: timezone });
}

/** Inclusive list of calendar dates ("yyyy-MM-dd") between two ISO dates. */
export function eachDateIso(fromIso: string, toIso: string): string[] {
  const start = parseISO(`${fromIso}T00:00:00Z`);
  const end = parseISO(`${toIso}T00:00:00Z`);
  const out: string[] = [];
  let cur = start;
  // Guard against pathological ranges.
  for (let i = 0; i < 366 && cur.getTime() <= end.getTime(); i++) {
    out.push(cur.toISOString().slice(0, 10));
    cur = addDays(cur, 1);
  }
  return out;
}

export function addMinutesUtc(d: Date, minutes: number): Date {
  return addMinutes(d, minutes);
}

/** True when [aStart, aEnd) and [bStart, bEnd) overlap (half-open intervals). */
export function intervalsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** Advance a date by one recurrence step. */
export function nextRecurrence(
  date: Date,
  pattern: 'weekly' | 'biweekly' | 'monthly',
): Date {
  switch (pattern) {
    case 'weekly':
      return addWeeks(date, 1);
    case 'biweekly':
      return addWeeks(date, 2);
    case 'monthly':
      return addMonths(date, 1);
  }
}

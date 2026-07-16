import {
  dayOfWeekInZone,
  eachDateIso,
  hhMmToMinutes,
  intervalsOverlap,
  isoDateInZone,
  nextRecurrence,
  parseHhMm,
  zonedWallClockToUtc,
} from './time.util';

describe('time.util', () => {
  describe('parseHhMm', () => {
    it('parses valid times', () => {
      expect(parseHhMm('09:30')).toEqual({ hours: 9, minutes: 30 });
      expect(parseHhMm('23:59')).toEqual({ hours: 23, minutes: 59 });
    });
    it('throws on malformed input', () => {
      expect(() => parseHhMm('25:00')).toThrow();
      expect(() => parseHhMm('9-30')).toThrow();
      expect(() => parseHhMm('')).toThrow();
    });
  });

  describe('hhMmToMinutes', () => {
    it('converts to minutes since midnight', () => {
      expect(hhMmToMinutes('00:00')).toBe(0);
      expect(hhMmToMinutes('01:30')).toBe(90);
      expect(hhMmToMinutes('23:59')).toBe(1439);
    });
  });

  describe('zonedWallClockToUtc', () => {
    it('converts New York winter (EST, UTC-5) wall clock to UTC', () => {
      const d = zonedWallClockToUtc('2026-01-15', '09:00', 'America/New_York');
      expect(d.toISOString()).toBe('2026-01-15T14:00:00.000Z');
    });

    it('converts New York summer (EDT, UTC-4) wall clock to UTC', () => {
      const d = zonedWallClockToUtc('2026-07-15', '09:00', 'America/New_York');
      expect(d.toISOString()).toBe('2026-07-15T13:00:00.000Z');
    });

    it('handles a UTC location as identity', () => {
      const d = zonedWallClockToUtc('2026-07-15', '09:00', 'UTC');
      expect(d.toISOString()).toBe('2026-07-15T09:00:00.000Z');
    });

    it('handles a positive-offset zone (Tokyo, UTC+9)', () => {
      const d = zonedWallClockToUtc('2026-07-15', '09:00', 'Asia/Tokyo');
      expect(d.toISOString()).toBe('2026-07-15T00:00:00.000Z');
    });

    it('resolves times across the DST spring-forward correctly', () => {
      // On 2026-03-08 NY springs forward at 02:00 -> 03:00. 09:00 is EDT (UTC-4).
      const before = zonedWallClockToUtc('2026-03-07', '09:00', 'America/New_York');
      const after = zonedWallClockToUtc('2026-03-08', '09:00', 'America/New_York');
      expect(before.toISOString()).toBe('2026-03-07T14:00:00.000Z'); // EST
      expect(after.toISOString()).toBe('2026-03-08T13:00:00.000Z'); // EDT
    });
  });

  describe('isoDateInZone', () => {
    it('returns the local calendar date for a UTC instant', () => {
      // 2026-07-16T02:00Z is still 2026-07-15 (22:00) in New York.
      const utc = new Date('2026-07-16T02:00:00Z');
      expect(isoDateInZone(utc, 'America/New_York')).toBe('2026-07-15');
      expect(isoDateInZone(utc, 'UTC')).toBe('2026-07-16');
    });
  });

  describe('dayOfWeekInZone', () => {
    it('computes the weekday in the given zone', () => {
      // 2026-07-15 is a Wednesday (3).
      expect(dayOfWeekInZone('2026-07-15', 'UTC')).toBe(3);
      expect(dayOfWeekInZone('2026-07-15', 'America/New_York')).toBe(3);
    });
  });

  describe('eachDateIso', () => {
    it('lists inclusive date range', () => {
      expect(eachDateIso('2026-07-15', '2026-07-17')).toEqual([
        '2026-07-15',
        '2026-07-16',
        '2026-07-17',
      ]);
    });
    it('returns single date when from == to', () => {
      expect(eachDateIso('2026-07-15', '2026-07-15')).toEqual(['2026-07-15']);
    });
    it('returns empty when to < from', () => {
      expect(eachDateIso('2026-07-17', '2026-07-15')).toEqual([]);
    });
  });

  describe('intervalsOverlap', () => {
    const d = (h: number) => new Date(Date.UTC(2026, 6, 15, h));
    it('detects overlap', () => {
      expect(intervalsOverlap(d(9), d(11), d(10), d(12))).toBe(true);
    });
    it('treats touching edges as non-overlapping (half-open)', () => {
      expect(intervalsOverlap(d(9), d(10), d(10), d(11))).toBe(false);
    });
    it('detects containment', () => {
      expect(intervalsOverlap(d(9), d(12), d(10), d(11))).toBe(true);
    });
  });

  describe('nextRecurrence', () => {
    const base = new Date('2026-07-15T09:00:00Z');
    it('weekly adds 7 days', () => {
      expect(nextRecurrence(base, 'weekly').toISOString()).toBe('2026-07-22T09:00:00.000Z');
    });
    it('biweekly adds 14 days', () => {
      expect(nextRecurrence(base, 'biweekly').toISOString()).toBe('2026-07-29T09:00:00.000Z');
    });
    it('monthly adds one month', () => {
      expect(nextRecurrence(base, 'monthly').toISOString()).toBe('2026-08-15T09:00:00.000Z');
    });
  });
});

import { SlotGeneratorService, TimeWindow } from './slot-generator.service';

const utc = (y: number, mo: number, d: number, h: number, mi = 0): Date =>
  new Date(Date.UTC(y, mo - 1, d, h, mi));

const window = (start: Date, end: Date): TimeWindow => ({ start, end });

describe('SlotGeneratorService', () => {
  let svc: SlotGeneratorService;

  beforeEach(() => {
    svc = new SlotGeneratorService();
  });

  describe('generate — basic spacing', () => {
    it('generates back-to-back slots when buffer is 0', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
      });
      expect(slots).toHaveLength(3);
      expect(slots[0].start).toEqual(utc(2026, 8, 1, 9));
      expect(slots[0].end).toEqual(utc(2026, 8, 1, 10));
      expect(slots[1].start).toEqual(utc(2026, 8, 1, 10));
      expect(slots[2].start).toEqual(utc(2026, 8, 1, 11));
      expect(slots.every((s) => s.available)).toBe(true);
    });

    it('spaces slots by duration + buffer', () => {
      // 30m duration + 15m buffer = 45m step, in a 3h window.
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 30,
        bufferMinutes: 15,
        existingBookings: [],
        maxConcurrent: 1,
      });
      // starts: 09:00, 09:45, 10:30, 11:15 (ends 11:45) => 4 slots
      expect(slots.map((s) => s.start)).toEqual([
        utc(2026, 8, 1, 9, 0),
        utc(2026, 8, 1, 9, 45),
        utc(2026, 8, 1, 10, 30),
        utc(2026, 8, 1, 11, 15),
      ]);
      expect(slots[0].end).toEqual(utc(2026, 8, 1, 9, 30));
    });

    it('does not emit a slot that would overflow the window', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 10, 30))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
      });
      // 09:00-10:00 fits; next 10:00-11:00 overflows 10:30.
      expect(slots).toHaveLength(1);
    });

    it('returns nothing for a zero or negative duration', () => {
      expect(
        svc.generate({
          windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
          durationMinutes: 0,
          bufferMinutes: 0,
          existingBookings: [],
          maxConcurrent: 1,
        }),
      ).toEqual([]);
    });
  });

  describe('generate — breaks (multiple windows per day)', () => {
    it('generates independent slots for a morning and afternoon window', () => {
      const slots = svc.generate({
        windows: [
          window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12)), // morning
          window(utc(2026, 8, 1, 14), utc(2026, 8, 1, 18)), // afternoon after lunch
        ],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
      });
      // 3 morning + 4 afternoon
      expect(slots).toHaveLength(7);
      // No slot falls inside the 12:00-14:00 lunch break.
      expect(slots.some((s) => s.start >= utc(2026, 8, 1, 12) && s.start < utc(2026, 8, 1, 14))).toBe(
        false,
      );
    });

    it('sorts unordered windows chronologically', () => {
      const slots = svc.generate({
        windows: [
          window(utc(2026, 8, 1, 14), utc(2026, 8, 1, 16)),
          window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 11)),
        ],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
      });
      expect(slots[0].start).toEqual(utc(2026, 8, 1, 9));
      expect(slots[slots.length - 1].start).toEqual(utc(2026, 8, 1, 15));
    });
  });

  describe('generate — conflicts with existing bookings', () => {
    it('marks a slot unavailable when a booking overlaps it', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [{ start: utc(2026, 8, 1, 10), end: utc(2026, 8, 1, 11) }],
        maxConcurrent: 1,
      });
      const tenAm = slots.find((s) => s.start.getTime() === utc(2026, 8, 1, 10).getTime());
      expect(tenAm?.available).toBe(false);
      const nineAm = slots.find((s) => s.start.getTime() === utc(2026, 8, 1, 9).getTime());
      expect(nineAm?.available).toBe(true);
    });

    it('treats half-open intervals correctly (touching edges do not conflict)', () => {
      // Booking 09:00-10:00 should NOT block the 10:00-11:00 slot.
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [{ start: utc(2026, 8, 1, 9), end: utc(2026, 8, 1, 10) }],
        maxConcurrent: 1,
      });
      const tenAm = slots.find((s) => s.start.getTime() === utc(2026, 8, 1, 10).getTime());
      expect(tenAm?.available).toBe(true);
    });

    it('detects partial overlaps', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [{ start: utc(2026, 8, 1, 9, 30), end: utc(2026, 8, 1, 10, 30) }],
        maxConcurrent: 1,
      });
      // Overlaps both 09:00-10:00 and 10:00-11:00.
      expect(slots[0].available).toBe(false);
      expect(slots[1].available).toBe(false);
      expect(slots[2].available).toBe(true);
    });
  });

  describe('generate — max concurrent capacity', () => {
    it('keeps a slot available until concurrent bookings reach capacity', () => {
      const at10 = { start: utc(2026, 8, 1, 10), end: utc(2026, 8, 1, 11) };
      const gen = (n: number) =>
        svc.generate({
          windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
          durationMinutes: 60,
          bufferMinutes: 0,
          existingBookings: Array.from({ length: n }, () => ({ ...at10 })),
          maxConcurrent: 5,
        });
      const slotAt10 = (n: number) =>
        gen(n).find((s) => s.start.getTime() === at10.start.getTime())!;

      expect(slotAt10(4).available).toBe(true); // 4 < 5
      expect(slotAt10(4).bookedCount).toBe(4);
      expect(slotAt10(5).available).toBe(false); // capacity reached
    });

    it('treats maxConcurrent < 1 as 1', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 10))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [{ start: utc(2026, 8, 1, 9), end: utc(2026, 8, 1, 10) }],
        maxConcurrent: 0,
      });
      expect(slots[0].available).toBe(false);
    });
  });

  describe('generate — notBefore (no past slots)', () => {
    it('marks slots starting before notBefore as unavailable', () => {
      const slots = svc.generate({
        windows: [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 12))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
        notBefore: utc(2026, 8, 1, 10, 30),
      });
      expect(slots[0].available).toBe(false); // 09:00
      expect(slots[1].available).toBe(false); // 10:00
      expect(slots[2].available).toBe(true); // 11:00
    });
  });

  describe('generate — multi-day / DST boundary windows', () => {
    it('handles a window that is 1 hour shorter on a spring-forward day', () => {
      // Simulate America/New_York spring forward 2026-03-08: local 09:00-17:00
      // is 8 wall-clock hours but the availability service resolves the UTC
      // window; here we pass a 7h UTC window and expect 7 one-hour slots.
      const slots = svc.generate({
        windows: [window(utc(2026, 3, 8, 13), utc(2026, 3, 8, 20))],
        durationMinutes: 60,
        bufferMinutes: 0,
        existingBookings: [],
        maxConcurrent: 1,
      });
      expect(slots).toHaveLength(7);
    });
  });

  describe('isSlotBookable', () => {
    const windows = [window(utc(2026, 8, 1, 9), utc(2026, 8, 1, 17))];

    it('returns true for a free slot inside a window', () => {
      expect(
        svc.isSlotBookable({
          windows,
          start: utc(2026, 8, 1, 10),
          end: utc(2026, 8, 1, 11),
          existingBookings: [],
          maxConcurrent: 1,
        }),
      ).toBe(true);
    });

    it('returns false when the slot falls outside every window', () => {
      expect(
        svc.isSlotBookable({
          windows,
          start: utc(2026, 8, 1, 18),
          end: utc(2026, 8, 1, 19),
          existingBookings: [],
          maxConcurrent: 1,
        }),
      ).toBe(false);
    });

    it('returns false when capacity is reached', () => {
      expect(
        svc.isSlotBookable({
          windows,
          start: utc(2026, 8, 1, 10),
          end: utc(2026, 8, 1, 11),
          existingBookings: [{ start: utc(2026, 8, 1, 10), end: utc(2026, 8, 1, 11) }],
          maxConcurrent: 1,
        }),
      ).toBe(false);
    });

    it('allows a slot that only touches the edge of an existing booking', () => {
      expect(
        svc.isSlotBookable({
          windows,
          start: utc(2026, 8, 1, 11),
          end: utc(2026, 8, 1, 12),
          existingBookings: [{ start: utc(2026, 8, 1, 10), end: utc(2026, 8, 1, 11) }],
          maxConcurrent: 1,
        }),
      ).toBe(true);
    });

    it('rejects a slot that partially exceeds the window end', () => {
      expect(
        svc.isSlotBookable({
          windows,
          start: utc(2026, 8, 1, 16, 30),
          end: utc(2026, 8, 1, 17, 30),
          existingBookings: [],
          maxConcurrent: 1,
        }),
      ).toBe(false);
    });
  });
});

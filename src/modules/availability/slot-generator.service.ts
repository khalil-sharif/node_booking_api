import { Injectable } from '@nestjs/common';
import { addMinutesUtc, intervalsOverlap } from '../../common/time/time.util';

export interface TimeWindow {
  /** UTC instant the window opens. */
  start: Date;
  /** UTC instant the window closes. */
  end: Date;
}

export interface ExistingBooking {
  start: Date;
  end: Date;
}

export interface GeneratedSlot {
  start: Date;
  end: Date;
  available: boolean;
  /** How many concurrent bookings already occupy this slot. */
  bookedCount: number;
}

export interface SlotGenerationInput {
  windows: TimeWindow[];
  durationMinutes: number;
  bufferMinutes: number;
  existingBookings: ExistingBooking[];
  maxConcurrent: number;
  /** Slots whose start is before this instant are dropped (no booking in the past). */
  notBefore?: Date;
}

/**
 * Pure slot-generation domain logic. Deliberately DB- and timezone-free: all
 * inputs are already-resolved UTC instants. This is the single most important
 * unit to test — see slot-generator.service.spec.ts.
 *
 * Algorithm per window:
 *   step = duration + buffer
 *   slot_n.start = window.start + n * step
 *   slot_n.end   = slot_n.start + duration
 *   emit while slot_n.end <= window.end
 * A slot is unavailable when the number of existing bookings overlapping it is
 * >= maxConcurrent, or when it starts before `notBefore`.
 */
@Injectable()
export class SlotGeneratorService {
  generate(input: SlotGenerationInput): GeneratedSlot[] {
    const { durationMinutes, bufferMinutes, maxConcurrent } = input;
    if (durationMinutes <= 0) return [];
    const step = durationMinutes + Math.max(0, bufferMinutes);
    const slots: GeneratedSlot[] = [];

    // Sort/normalize windows so output is chronological.
    const windows = [...input.windows].sort((a, b) => a.start.getTime() - b.start.getTime());

    for (const window of windows) {
      let start = window.start;
      // Safety cap: a day has at most 24*60 one-minute slots.
      for (let i = 0; i < 1440; i++) {
        const end = addMinutesUtc(start, durationMinutes);
        if (end.getTime() > window.end.getTime()) break;

        const bookedCount = input.existingBookings.filter((b) =>
          intervalsOverlap(start, end, b.start, b.end),
        ).length;

        const inPast = input.notBefore ? start.getTime() < input.notBefore.getTime() : false;
        const available = !inPast && bookedCount < Math.max(1, maxConcurrent);

        slots.push({ start, end, available, bookedCount });
        start = addMinutesUtc(start, step);
      }
    }
    return slots;
  }

  /**
   * Real-time single-slot availability check used at booking creation time
   * (never trusts the cache). Returns true if the requested [start, end) fits
   * in a window and has capacity.
   */
  isSlotBookable(input: {
    windows: TimeWindow[];
    start: Date;
    end: Date;
    existingBookings: ExistingBooking[];
    maxConcurrent: number;
  }): boolean {
    const fitsWindow = input.windows.some(
      (w) => input.start.getTime() >= w.start.getTime() && input.end.getTime() <= w.end.getTime(),
    );
    if (!fitsWindow) return false;
    const overlapping = input.existingBookings.filter((b) =>
      intervalsOverlap(input.start, input.end, b.start, b.end),
    ).length;
    return overlapping < Math.max(1, input.maxConcurrent);
  }
}

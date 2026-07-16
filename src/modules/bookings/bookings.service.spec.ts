import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingsService } from './bookings.service';

/**
 * Focused unit tests for the pure cancellation-policy logic. Collaborators that
 * aren't exercised here are passed as undefined casts.
 */
describe('BookingsService.evaluateCancellationPolicy', () => {
  const build = (overrides: Record<string, unknown>) => {
    const config = {
      get: (key: string) => overrides[key],
    } as unknown as ConfigService;
    return new BookingsService(
      undefined as any,
      config,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
    );
  };

  const now = new Date('2026-07-15T12:00:00Z');

  it('is free when cancelling before the deadline', () => {
    const svc = build({
      'policy.cancellationDeadlineHours': 24,
      'policy.lateCancellationFeePercent': 50,
      'policy.blockLateCancellation': false,
    });
    const start = new Date('2026-07-17T12:00:00Z'); // 48h away
    expect(svc.evaluateCancellationPolicy(start, 100, now)).toEqual({ late: false, fee: null });
  });

  it('charges a percentage fee when cancelling after the deadline', () => {
    const svc = build({
      'policy.cancellationDeadlineHours': 24,
      'policy.lateCancellationFeePercent': 50,
      'policy.blockLateCancellation': false,
    });
    const start = new Date('2026-07-15T20:00:00Z'); // 8h away
    expect(svc.evaluateCancellationPolicy(start, 100, now)).toEqual({ late: true, fee: 50 });
  });

  it('rounds the fee to 2 decimals', () => {
    const svc = build({
      'policy.cancellationDeadlineHours': 24,
      'policy.lateCancellationFeePercent': 33,
      'policy.blockLateCancellation': false,
    });
    const start = new Date('2026-07-15T20:00:00Z');
    expect(svc.evaluateCancellationPolicy(start, 49.99, now).fee).toBeCloseTo(16.5, 2);
  });

  it('blocks cancellation entirely when configured', () => {
    const svc = build({
      'policy.cancellationDeadlineHours': 24,
      'policy.blockLateCancellation': true,
    });
    const start = new Date('2026-07-15T20:00:00Z');
    expect(() => svc.evaluateCancellationPolicy(start, 100, now)).toThrow(ForbiddenException);
  });

  it('is free exactly at the deadline boundary', () => {
    const svc = build({
      'policy.cancellationDeadlineHours': 24,
      'policy.blockLateCancellation': false,
      'policy.lateCancellationFeePercent': 50,
    });
    const start = new Date('2026-07-16T12:00:00Z'); // exactly 24h
    expect(svc.evaluateCancellationPolicy(start, 100, now)).toEqual({ late: false, fee: null });
  });
});

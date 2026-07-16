import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * Fires N concurrent booking requests at the SAME slot and asserts exactly one
 * succeeds. This is the regression test for the PostgreSQL advisory-lock
 * double-booking prevention in BookingsService.createWithLock.
 *
 * Requires a running Postgres + Redis and a migrated database.
 */
describe('Concurrent booking (advisory lock)', () => {
  let app: INestApplication;

  const iso = (offsetDays: number, hhmm: string) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offsetDays);
    const [h, m] = hhmm.split(':').map(Number);
    d.setUTCHours(h, m, 0, 0);
    return d.toISOString();
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('allows only one of many simultaneous bookings for the same slot', async () => {
    const api = () => request(app.getHttpServer());
    const stamp = Date.now();

    const location = (
      await api().post('/api/v1/locations').send({ name: `L${stamp}`, timezone: 'UTC' })
    ).body;
    const service = (
      await api()
        .post('/api/v1/services')
        .send({ name: `S${stamp}`, durationMinutes: 60, maxConcurrent: 1, price: 10 })
    ).body;
    const staff = (
      await api()
        .post('/api/v1/staff')
        .send({
          name: `Staff${stamp}`,
          email: `staff_${stamp}@example.com`,
          serviceIds: [service.id],
          locationIds: [location.id],
        })
    ).body;
    await api()
      .put(`/api/v1/staff/${staff.id}/availability`)
      .send({
        rules: Array.from({ length: 7 }, (_, dow) => ({
          locationId: location.id,
          dayOfWeek: dow,
          startTime: '09:00',
          endTime: '17:00',
        })),
      });

    const startTime = iso(1, '10:00');
    const attempts = Array.from({ length: 8 }, (_, i) =>
      api()
        .post('/api/v1/bookings')
        .send({
          customerName: `C${i}`,
          customerEmail: `c_${stamp}_${i}@example.com`,
          serviceId: service.id,
          staffId: staff.id,
          locationId: location.id,
          startTime,
        }),
    );

    const results = await Promise.all(attempts);
    const created = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);

    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(7);
  });
});

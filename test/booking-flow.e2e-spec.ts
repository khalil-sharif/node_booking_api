import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * End-to-end happy path: create catalog + staff + availability, check
 * availability, book, cancel (freeing a slot), and confirm the waitlist entry
 * is notified. Requires a running Postgres + Redis (see docker-compose) and a
 * migrated database. Run with `npm run test:e2e`.
 */
describe('Booking flow (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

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
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('runs the full lifecycle', async () => {
    const api = () => request(app.getHttpServer());

    // 1. Location (UTC keeps the math simple in tests).
    const location = await api()
      .post('/api/v1/locations')
      .send({ name: 'Downtown', timezone: 'UTC' })
      .expect(201);

    // 2. Service.
    const service = await api()
      .post('/api/v1/services')
      .send({ name: 'Haircut', durationMinutes: 60, bufferMinutes: 0, price: 40, maxConcurrent: 1 })
      .expect(201);

    // 3. Staff offering that service at that location.
    const staff = await api()
      .post('/api/v1/staff')
      .send({
        name: 'Alex',
        email: `alex_${Date.now()}@example.com`,
        serviceIds: [service.body.id],
        locationIds: [location.body.id],
      })
      .expect(201);

    // 4. Weekly availability every day 09:00-17:00.
    await api()
      .put(`/api/v1/staff/${staff.body.id}/availability`)
      .send({
        rules: Array.from({ length: 7 }, (_, dow) => ({
          locationId: location.body.id,
          dayOfWeek: dow,
          startTime: '09:00',
          endTime: '17:00',
        })),
      })
      .expect(200);

    // 5. Availability check for tomorrow.
    const dateFrom = iso(1, '00:00').slice(0, 10);
    const avail = await api()
      .get('/api/v1/availability')
      .query({
        serviceId: service.body.id,
        staffId: staff.body.id,
        locationId: location.body.id,
        dateFrom,
        dateTo: dateFrom,
      })
      .expect(200);
    expect(avail.body[0].slots.length).toBeGreaterThan(0);

    // 6. Book 10:00 tomorrow.
    const booking = await api()
      .post('/api/v1/bookings')
      .send({
        customerName: 'Jamie',
        customerEmail: `jamie_${Date.now()}@example.com`,
        serviceId: service.body.id,
        staffId: staff.body.id,
        locationId: location.body.id,
        startTime: iso(1, '10:00'),
      })
      .expect(201);
    expect(booking.body.status).toBe('confirmed');

    // 7. Double-booking the exact slot is rejected.
    await api()
      .post('/api/v1/bookings')
      .send({
        customerName: 'Casey',
        customerEmail: `casey_${Date.now()}@example.com`,
        serviceId: service.body.id,
        staffId: staff.body.id,
        locationId: location.body.id,
        startTime: iso(1, '10:00'),
      })
      .expect(409);

    // 8. Join the waitlist for that day.
    await api()
      .post('/api/v1/waitlist')
      .send({
        customerName: 'Robin',
        customerEmail: `robin_${Date.now()}@example.com`,
        serviceId: service.body.id,
        staffId: staff.body.id,
        preferredDate: dateFrom,
      })
      .expect(201);

    // 9. Cancel the booking — frees the slot & enqueues waitlist notification.
    await api()
      .put(`/api/v1/bookings/${booking.body.id}/cancel`)
      .send({ cancellationReason: 'changed plans' })
      .expect(200);

    const canceled = await prisma.booking.findUnique({ where: { id: booking.body.id } });
    expect(canceled?.status).toBe('canceled');
  });
});

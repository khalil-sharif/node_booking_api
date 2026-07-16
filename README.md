# booking-api-nodejs

A production-ready **booking & appointment scheduling API** for salons, clinics, restaurants and any service-based business. It handles the genuinely hard parts of scheduling: timezone-correct availability, conflict detection, double-booking prevention under concurrency, recurring bookings, buffer times, waitlists, automated reminders and iCal sync.

Built with **NestJS 10 · TypeScript 5 · Prisma (PostgreSQL) · Redis · BullMQ · date-fns-tz · ical-generator · Docker · Jest**.

---

## Table of contents

- [Features](#features)
- [Architecture](#architecture)
- [Booking flow](#booking-flow)
- [The slot-generation algorithm](#the-slot-generation-algorithm)
- [Timezone handling](#timezone-handling)
- [Double-booking prevention](#double-booking-prevention)
- [Cancellation policy configuration](#cancellation-policy-configuration)
- [Reminders & waitlist (BullMQ)](#reminders--waitlist-bullmq)
- [iCal setup](#ical-setup)
- [Getting started](#getting-started)
- [API reference](#api-reference)
- [Testing](#testing)
- [Project structure](#project-structure)

---

## Features

| Domain | What it does |
| --- | --- |
| **Service catalog** | Duration, buffer time, price, currency, category, `maxConcurrent` (haircut = 1, group class = 20), soft delete |
| **Staff & availability** | Weekly recurring rules (multiple per day → breaks), date-specific overrides (different hours / blocked for vacation), per-location |
| **Slot generation** | Timezone-correct slot engine with conflict detection, buffer spacing, concurrency caps, Redis caching |
| **Bookings** | Create (auto-assign staff optional), confirm, reschedule, cancel, complete, no-show, walk-in |
| **Recurring** | Weekly / biweekly / monthly series, skips unavailable dates, cancel one or the whole group |
| **Waitlist** | Join / leave; auto-notify matching customers when a slot frees up; auto-expire stale entries |
| **Reminders** | BullMQ delayed jobs 24h and 1h before; canceled on cancel/reschedule |
| **Calendar** | iCal (`.ics`) export per staff or per customer for live subscription |
| **Multi-location & timezone** | Every location has an IANA timezone; storage is UTC, display is local |
| **Analytics** | Bookings, revenue, staff utilization, cancellation/no-show rates, lead time, peak hours, top customers |

---

## Architecture

NestJS modular, domain-driven. Everything time-sensitive funnels through two services:

- **`SlotGeneratorService`** — *pure* domain logic (no DB, no timezones). Takes already-resolved UTC windows and existing bookings, emits slots. This is the most heavily unit-tested unit in the repo.
- **`AvailabilityService`** — resolves weekly rules + overrides into UTC windows for a location's timezone, loads conflicting bookings, calls the generator, caches in Redis.

```mermaid
graph TD
  Client -->|HTTP| API[NestJS API]
  API --> Avail[AvailabilityService]
  Avail --> Gen[SlotGeneratorService pure]
  Avail --> Cache[(Redis slot cache)]
  API --> Bookings[BookingsService]
  Bookings -->|advisory lock| DB[(PostgreSQL / Prisma)]
  Bookings -->|enqueue| Q[(BullMQ queues)]
  Worker[bullmq-worker] --> Q
  Worker --> Notify[Email/SMS placeholder]
  Worker --> DB
```

---

## Booking flow

```mermaid
flowchart LR
  A[Check availability] --> B[Select slot]
  B --> C[Create booking]
  C -->|advisory lock + re-check| D{Slot still free?}
  D -- no --> E[409 Conflict]
  D -- yes --> F[Confirm / pending]
  F --> G[Schedule 24h & 1h reminders]
  G --> H[Reminders sent]
  H --> I[Complete]
  F -.cancel.-> J[Release slot]
  J --> K[Notify waitlist]
```

---

## The slot-generation algorithm

For `GET /availability?serviceId&staffId&locationId&dateFrom&dateTo`:

1. **Resolve windows per date.** For each calendar date in the range, compute the weekday *in the location's timezone*, gather the staff member's weekly `availability_rules` for that weekday+location, then apply `availability_overrides`:
   - a **blocked** override → the whole date is unavailable;
   - a **timed** override → its hours *replace* the weekly rules for that date.
2. **Convert to UTC.** Each `HH:mm` wall-clock boundary is converted to an absolute UTC instant with `date-fns-tz` (DST-aware).
3. **Generate slots.** Within each window, starting at the window start:
   ```
   step        = duration + buffer
   slot_n.start = window.start + n * step
   slot_n.end   = slot_n.start + duration
   emit while slot_n.end <= window.end
   ```
4. **Remove conflicts.** Query active bookings (`pending`, `confirmed`, `in_progress`) for the staff member overlapping the slot. Overlap uses **half-open intervals** `[start, end)`, so a 09:00–10:00 booking does *not* block a 10:00–11:00 slot.
5. **Honor `maxConcurrent`.** A slot stays available until the number of overlapping bookings reaches `service.maxConcurrent` (e.g. a 20-person class allows 20 concurrent).
6. **Drop past slots** (`notBefore = now`).
7. **Render in the location timezone**, and **cache** the result in Redis (`SLOT_CACHE_TTL_SECONDS`, default 300s). The cache is invalidated whenever a booking is created/canceled/rescheduled for that staff member.

The generator is deliberately pure and timezone-free — all the timezone reasoning happens in `AvailabilityService` before the generator ever runs. See `src/modules/availability/slot-generator.service.spec.ts` for the full edge-case matrix (buffers, breaks, partial overlaps, capacity, DST-shortened windows, multi-day ranges).

---

## Timezone handling

- **Storage is always UTC.** Every `DateTime` column (booking `start_time`/`end_time`, reminders, etc.) is a UTC instant.
- **Availability is local.** `availability_rules.start_time`/`end_time` are `HH:mm` wall-clock strings interpreted in `location.timezone` (an IANA id like `America/New_York`).
- **Conversion is centralized** in `src/common/time/time.util.ts`:
  - `zonedWallClockToUtc(date, "HH:mm", tz)` → UTC instant (DST-correct);
  - `isoDateInZone(utc, tz)` / `formatInZone(utc, tz)` → local rendering;
  - `dayOfWeekInZone(date, tz)` → weekday for rule matching.
- **API I/O.** `startTime` is accepted as ISO-8601 with an offset (e.g. `2026-08-01T09:00:00-04:00`) and returned in the location's local offset for availability slots.

This means a "09:00" rule in New York correctly maps to `14:00Z` in winter (EST) and `13:00Z` in summer (EDT) — verified in `time.util.spec.ts`.

---

## Double-booking prevention

Booking creation runs inside a Prisma transaction guarded by a **PostgreSQL transaction-scoped advisory lock** keyed on `(staff, day)`:

```sql
SELECT pg_advisory_xact_lock(hash(staff), hash(day));
```

Concurrent attempts for the same staff member on the same day serialize on that lock. Inside the lock we **re-check availability in real time against committed rows** (never the Redis cache) and only then insert. The concurrency regression test (`test/concurrency.e2e-spec.ts`) fires 8 simultaneous requests at one slot and asserts exactly one `201` and seven `409`s.

---

## Cancellation policy configuration

Configured via environment variables (see `.env.example`):

| Variable | Meaning |
| --- | --- |
| `CANCELLATION_DEADLINE_HOURS` | Free-cancellation window before start (default 24) |
| `BLOCK_LATE_CANCELLATION` | If `true`, cancellations after the deadline are rejected (`403`) |
| `LATE_CANCELLATION_FEE_PERCENT` | Otherwise, fee = this % of the service price |
| `MAX_RESCHEDULES` | Max reschedules per booking (default 3) |
| `REQUIRE_MANUAL_CONFIRMATION` | Create bookings as `pending` instead of `confirmed` |

Logic lives in `BookingsService.evaluateCancellationPolicy` (unit-tested in `bookings.service.spec.ts`).

---

## Reminders & waitlist (BullMQ)

Two queues run in a **separate worker process** (`npm run worker`, or the `bullmq-worker` container):

- **`reminders`** — delayed jobs fire 24h and 1h before the appointment. The job re-reads the booking and skips if it's no longer active. Jobs are removed when a booking is canceled/rescheduled.
- **`waitlist`** — on cancellation, the API enqueues a "slot opened" job; the worker notifies matching `waiting` entries (FIFO) and marks them `notified`. An hourly repeatable job expires entries whose preferred date has passed.

Notifications are sent through `NotificationService` (a logging placeholder — swap the body for SendGrid/SES/Twilio in one place).

---

## iCal setup

`GET /api/v1/bookings/calendar.ics?staffId=<id>` or `?customerId=<id>` returns a `text/calendar` document built with `ical-generator`. Point any calendar app at the URL to subscribe:

- **Google Calendar** → *Other calendars → From URL*
- **Apple Calendar** → *File → New Calendar Subscription*

Each event carries the service name (summary), start/end (UTC), location, and a description with staff, customer and notes.

---

## Getting started

### With Docker (recommended)

```bash
cp .env.example .env
docker compose up --build
# API      → http://localhost:3000  (Swagger at /docs)
# pgAdmin  → http://localhost:5050  (admin@booking.local / admin)
```

The `api` container runs `prisma migrate deploy` on start; `bullmq-worker` runs the queues.

### Local development

```bash
cp .env.example .env
npm install
npm run prisma:generate
npm run prisma:migrate      # creates the schema in your local Postgres
npm run prisma:seed         # optional demo data
npm run start:dev           # API with watch
npm run worker              # in a second terminal: BullMQ worker
```

> The `.env.example` defaults assume Postgres and Redis on localhost. Adjust `DATABASE_URL` / `REDIS_*` as needed.

---

## API reference

Base path: `/api/v1`. Interactive docs at `/docs` (Swagger).

### Services & categories
| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/services` | List services (`?categoryId`, `?includeInactive`) |
| `POST` | `/services` | Create service |
| `GET` | `/services/:id` | Service detail |
| `PUT` | `/services/:id` | Update service |
| `DELETE` | `/services/:id` | Soft-delete service |
| `GET/POST/DELETE` | `/categories` | Category grouping |

### Staff & availability
| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/staff` | List staff (`?serviceId`, `?locationId`) |
| `POST` | `/staff` | Create staff (with service/location assignments) |
| `PUT` | `/staff/:id` | Update staff |
| `PUT` | `/staff/:id/availability` | Replace weekly availability rules |
| `PUT` | `/staff/:id/overrides` | Add date overrides / blocks |
| `GET` | `/availability` | **Get available slots** (`serviceId,staffId?,locationId,dateFrom,dateTo`) |

### Bookings
| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/bookings` | Create booking (staff optional → auto-assign) |
| `GET` | `/bookings` | List (filters + pagination) |
| `GET` | `/bookings/:id` | Detail |
| `PUT` | `/bookings/:id/confirm` | Confirm a pending booking |
| `PUT` | `/bookings/:id/reschedule` | Reschedule |
| `PUT` | `/bookings/:id/cancel` | Cancel (applies policy, notifies waitlist) |
| `PUT` | `/bookings/:id/no-show` | Mark no-show |
| `PUT` | `/bookings/:id/complete` | Mark completed |
| `POST` | `/bookings/recurring` | Create a recurring series |
| `PUT` | `/bookings/recurring/:groupId/cancel` | Cancel a whole series |
| `POST` | `/bookings/walk-in` | Create an in-progress walk-in |
| `GET` | `/bookings/calendar.ics` | iCal export (`?staffId` or `?customerId`) |

### Waitlist / customers / analytics
| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/waitlist` | Join waitlist |
| `GET` | `/waitlist` | List entries |
| `DELETE` | `/waitlist/:id` | Leave |
| `GET` | `/customers` | List (`?search`) |
| `GET` | `/customers/:id/bookings` | Booking history |
| `GET` | `/analytics/bookings` | Counts, rates, peak hours, lead time |
| `GET` | `/analytics/revenue` | Realized revenue + fees, by service/staff |
| `GET` | `/analytics/utilization` | Staff utilization (`dateFrom,dateTo` required) |
| `GET` | `/analytics/customers` | Repeat rate + top customers |

#### Example: create a booking

```bash
curl -X POST http://localhost:3000/api/v1/bookings \
  -H 'Content-Type: application/json' \
  -d '{
    "customerName": "Jamie Doe",
    "customerEmail": "jamie@example.com",
    "serviceId": "<service-uuid>",
    "staffId": "<staff-uuid>",
    "locationId": "<location-uuid>",
    "startTime": "2026-08-01T09:00:00-04:00"
  }'
```

---

## Testing

```bash
npm test            # unit tests
npm run test:cov    # coverage (thresholds enforced in package.json)
npm run test:e2e    # e2e + concurrency (needs Postgres + Redis running)
```

Coverage targets: **>85% on slot generation**, **>80% overall**. The slot generator and time utilities are covered exhaustively (buffers, breaks, half-open overlaps, capacity, DST boundaries, multi-day ranges). The e2e suite drives the full lifecycle and the advisory-lock concurrency guarantee.

---

## Project structure

```
booking-api-nodejs/
├── src/
│   ├── common/            # prisma, redis, queue, time, notifications, filters
│   ├── config/            # env-backed configuration
│   ├── modules/
│   │   ├── services/      # catalog + categories
│   │   ├── staff/         # staff CRUD, availability rules, overrides
│   │   ├── locations/     # multi-location + timezone
│   │   ├── customers/     # customers + history
│   │   ├── availability/  # SlotGeneratorService (pure) + AvailabilityService
│   │   ├── bookings/      # create/cancel/reschedule/recurring/walk-in
│   │   ├── waitlist/
│   │   ├── reminders/     # BullMQ scheduling
│   │   ├── calendar/      # iCal export
│   │   └── analytics/
│   ├── app.module.ts
│   ├── main.ts            # HTTP entrypoint
│   └── worker.ts          # BullMQ worker entrypoint
├── prisma/                # schema + seed
├── test/                  # e2e + concurrency
├── docker-compose.yml     # api, bullmq-worker, postgres, redis, pgadmin
└── Dockerfile
```

---

## License

MIT

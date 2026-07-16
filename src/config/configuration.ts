export interface AppConfig {
  env: string;
  port: number;
  apiPrefix: string;
  publicBaseUrl: string;
  database: { url: string };
  redis: { host: string; port: number; password?: string };
  slotCache: { ttlSeconds: number };
  policy: {
    cancellationDeadlineHours: number;
    lateCancellationFeePercent: number;
    blockLateCancellation: boolean;
    maxReschedules: number;
    requireManualConfirmation: boolean;
  };
  reminders: { enable24h: boolean; enable1h: boolean };
  ical: { prodId: string };
}

const toBool = (v: string | undefined, def = false): boolean =>
  v === undefined ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());

const toInt = (v: string | undefined, def: number): number => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : def;
};

export default (): AppConfig => ({
  env: process.env.NODE_ENV ?? 'development',
  port: toInt(process.env.PORT, 3000),
  apiPrefix: process.env.API_PREFIX ?? 'api/v1',
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: toInt(process.env.REDIS_PORT, 6379),
    password: process.env.REDIS_PASSWORD || undefined,
  },
  slotCache: {
    ttlSeconds: toInt(process.env.SLOT_CACHE_TTL_SECONDS, 300),
  },
  policy: {
    cancellationDeadlineHours: toInt(process.env.CANCELLATION_DEADLINE_HOURS, 24),
    lateCancellationFeePercent: toInt(process.env.LATE_CANCELLATION_FEE_PERCENT, 50),
    blockLateCancellation: toBool(process.env.BLOCK_LATE_CANCELLATION, false),
    maxReschedules: toInt(process.env.MAX_RESCHEDULES, 3),
    requireManualConfirmation: toBool(process.env.REQUIRE_MANUAL_CONFIRMATION, false),
  },
  reminders: {
    enable24h: toBool(process.env.REMINDER_24H_ENABLED, true),
    enable1h: toBool(process.env.REMINDER_1H_ENABLED, true),
  },
  ical: {
    prodId: process.env.ICAL_PRODID ?? '//booking-api-nodejs//Booking Calendar//EN',
  },
});

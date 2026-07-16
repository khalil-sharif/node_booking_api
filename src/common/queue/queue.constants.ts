export const QUEUE_REMINDERS = 'reminders';
export const QUEUE_WAITLIST = 'waitlist';

export const JOB_SEND_REMINDER = 'send-reminder';
export const JOB_PROCESS_WAITLIST = 'process-waitlist';
export const JOB_EXPIRE_WAITLIST = 'expire-waitlist';

export interface SendReminderJob {
  reminderId: string;
  bookingId: string;
  type: 'h24' | 'h1';
}

export interface ProcessWaitlistJob {
  serviceId: string;
  staffId?: string | null;
  locationId?: string | null;
  /** ISO date (yyyy-MM-dd) of the slot that just opened up. */
  date: string;
}

// Injection tokens for the BullMQ Queue instances.
export const REMINDERS_QUEUE = 'REMINDERS_QUEUE';
export const WAITLIST_QUEUE = 'WAITLIST_QUEUE';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { Booking, ReminderType } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  JOB_SEND_REMINDER,
  REMINDERS_QUEUE,
  SendReminderJob,
} from '../../common/queue/queue.constants';

const MS = { hour: 60 * 60 * 1000 };

@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(REMINDERS_QUEUE) private readonly queue: Queue,
  ) {}

  /**
   * Schedule the 24h and 1h reminders for a booking as BullMQ delayed jobs.
   * Reminders whose fire time is already in the past are skipped.
   */
  async scheduleForBooking(booking: Booking): Promise<void> {
    const now = Date.now();
    const start = booking.startTime.getTime();

    const plan: Array<{ type: ReminderType; fireAt: number; enabled: boolean }> = [
      {
        type: ReminderType.h24,
        fireAt: start - 24 * MS.hour,
        enabled: this.config.get<boolean>('reminders.enable24h') ?? true,
      },
      {
        type: ReminderType.h1,
        fireAt: start - 1 * MS.hour,
        enabled: this.config.get<boolean>('reminders.enable1h') ?? true,
      },
    ];

    for (const p of plan) {
      if (!p.enabled || p.fireAt <= now) continue;
      const reminder = await this.prisma.reminder.create({
        data: {
          bookingId: booking.id,
          type: p.type,
          scheduledAt: new Date(p.fireAt),
          channel: 'email',
        },
      });
      const jobData: SendReminderJob = {
        reminderId: reminder.id,
        bookingId: booking.id,
        type: p.type,
      };
      const job = await this.queue.add(JOB_SEND_REMINDER, jobData, {
        delay: p.fireAt - now,
        jobId: `reminder:${reminder.id}`,
        removeOnComplete: true,
        removeOnFail: 100,
      });
      await this.prisma.reminder.update({
        where: { id: reminder.id },
        data: { jobId: job.id },
      });
    }
  }

  /** Cancel all pending reminder jobs for a booking (on cancel/reschedule). */
  async cancelForBooking(bookingId: string): Promise<void> {
    const reminders = await this.prisma.reminder.findMany({
      where: { bookingId, sentAt: null },
    });
    for (const r of reminders) {
      if (r.jobId) {
        const job = await this.queue.getJob(r.jobId);
        if (job) await job.remove().catch(() => undefined);
      }
    }
    await this.prisma.reminder.deleteMany({ where: { bookingId, sentAt: null } });
    this.logger.debug(`Canceled ${reminders.length} reminders for booking ${bookingId}`);
  }

  async markSent(reminderId: string): Promise<void> {
    await this.prisma.reminder.update({
      where: { id: reminderId },
      data: { sentAt: new Date() },
    });
  }
}

import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { WaitlistStatus } from '@prisma/client';
import { IsDateString, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationService } from '../../common/notifications/notification.service';
import {
  JOB_PROCESS_WAITLIST,
  ProcessWaitlistJob,
  WAITLIST_QUEUE,
} from '../../common/queue/queue.constants';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class JoinWaitlistDto {
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() customerName?: string;
  @IsOptional() @IsString() customerEmail?: string;
  @IsUUID() serviceId: string;
  @IsOptional() @IsUUID() staffId?: string;
  @IsOptional() @IsUUID() locationId?: string;
  @IsDateString() preferredDate: string;
  @IsOptional() @Matches(HHMM) preferredTimeStart?: string;
  @IsOptional() @Matches(HHMM) preferredTimeEnd?: string;
}

@Injectable()
export class WaitlistService {
  private readonly logger = new Logger(WaitlistService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
    @Inject(WAITLIST_QUEUE) private readonly queue: Queue,
  ) {}

  async join(dto: JoinWaitlistDto) {
    let customerId = dto.customerId;
    if (!customerId) {
      if (!dto.customerEmail) {
        throw new NotFoundException('Provide customerId or customerEmail');
      }
      const customer = await this.prisma.customer.upsert({
        where: { email: dto.customerEmail },
        update: {},
        create: { name: dto.customerName ?? dto.customerEmail, email: dto.customerEmail },
      });
      customerId = customer.id;
    }
    return this.prisma.waitlist.create({
      data: {
        customerId,
        serviceId: dto.serviceId,
        staffId: dto.staffId,
        locationId: dto.locationId,
        preferredDate: new Date(`${dto.preferredDate}T00:00:00Z`),
        preferredTimeStart: dto.preferredTimeStart,
        preferredTimeEnd: dto.preferredTimeEnd,
      },
    });
  }

  list(params: { serviceId?: string; staffId?: string; status?: WaitlistStatus }) {
    return this.prisma.waitlist.findMany({
      where: { serviceId: params.serviceId, staffId: params.staffId, status: params.status },
      include: { customer: true, service: true, staff: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async leave(id: string) {
    const found = await this.prisma.waitlist.findUnique({ where: { id } });
    if (!found) throw new NotFoundException(`Waitlist entry ${id} not found`);
    return this.prisma.waitlist.delete({ where: { id } });
  }

  /** Enqueue a "slot opened" event (called by bookings on cancel). */
  async enqueueOpening(job: ProcessWaitlistJob): Promise<void> {
    await this.queue.add(JOB_PROCESS_WAITLIST, job, {
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  /**
   * Worker entrypoint: a slot for service+staff+date opened up. Notify matching
   * waiting entries in FIFO order. First to (re)book wins — we just notify.
   */
  async processOpening(job: ProcessWaitlistJob): Promise<number> {
    const date = new Date(`${job.date}T00:00:00Z`);
    const matches = await this.prisma.waitlist.findMany({
      where: {
        serviceId: job.serviceId,
        status: WaitlistStatus.waiting,
        preferredDate: date,
        OR: [{ staffId: job.staffId ?? undefined }, { staffId: null }],
      },
      include: { customer: true, service: true },
      orderBy: { createdAt: 'asc' },
    });

    for (const entry of matches) {
      await this.notifications.sendEmail(
        entry.customer.email,
        `A spot opened up for ${entry.service.name}`,
        `Good news ${entry.customer.name}! A ${entry.service.name} slot is now available on ${job.date}. Book now before it's gone.`,
      );
      await this.prisma.waitlist.update({
        where: { id: entry.id },
        data: { status: WaitlistStatus.notified, notifiedAt: new Date() },
      });
    }
    this.logger.log(`Notified ${matches.length} waitlist entries for opening on ${job.date}`);
    return matches.length;
  }

  /** Expire entries whose preferred date has passed. Run periodically. */
  async expireStale(now = new Date()): Promise<number> {
    const res = await this.prisma.waitlist.updateMany({
      where: {
        status: { in: [WaitlistStatus.waiting, WaitlistStatus.notified] },
        preferredDate: { lt: new Date(now.toISOString().slice(0, 10)) },
      },
      data: { status: WaitlistStatus.expired },
    });
    return res.count;
  }
}

import { Global, Module, Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import {
  QUEUE_REMINDERS,
  QUEUE_WAITLIST,
  REMINDERS_QUEUE,
  WAITLIST_QUEUE,
} from './queue.constants';

export const buildConnection = (config: ConfigService) => ({
  host: config.get<string>('redis.host'),
  port: config.get<number>('redis.port'),
  password: config.get<string>('redis.password'),
});

const remindersQueueProvider: Provider = {
  provide: REMINDERS_QUEUE,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    new Queue(QUEUE_REMINDERS, { connection: buildConnection(config) }),
};

const waitlistQueueProvider: Provider = {
  provide: WAITLIST_QUEUE,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    new Queue(QUEUE_WAITLIST, { connection: buildConnection(config) }),
};

@Global()
@Module({
  providers: [remindersQueueProvider, waitlistQueueProvider],
  exports: [REMINDERS_QUEUE, WAITLIST_QUEUE],
})
export class QueueModule {}

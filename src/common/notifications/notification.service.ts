import { Injectable, Logger } from '@nestjs/common';

/**
 * Placeholder notification transport. In production, swap the method bodies for
 * a real provider (SendGrid, SES, Twilio, ...). Kept as a single seam so the
 * rest of the app never imports a vendor SDK directly.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  async sendEmail(to: string, subject: string, body: string): Promise<void> {
    this.logger.log(`[EMAIL] to=${to} subject="${subject}"`);
    this.logger.debug(body);
  }

  async sendSms(to: string, body: string): Promise<void> {
    this.logger.log(`[SMS] to=${to} body="${body.slice(0, 60)}..."`);
  }
}

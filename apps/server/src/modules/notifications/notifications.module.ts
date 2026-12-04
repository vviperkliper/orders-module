import { Module } from '@nestjs/common';
import { EmailSender, SmtpEmailSender } from '../../infrastructure/email/email-sender.js';
import { FailureInjector } from '../../infrastructure/simulation/failure-injector.js';
import { NotificationsService } from './notifications.service.js';

/** Email delivery (worker only). EmailSender is an abstract token: SMTP here, fakes in tests. */
@Module({
  providers: [
    NotificationsService,
    FailureInjector,
    { provide: EmailSender, useClass: SmtpEmailSender },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}

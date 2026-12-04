import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /**
   * Stable per notification. Sent as Message-ID and X-Idempotency-Key so a duplicate caused
   * by at-least-once delivery is recognisable (and de-duplicated by providers that support it).
   */
  idempotencyKey: string;
}

export abstract class EmailSender {
  abstract send(message: EmailMessage): Promise<void>;
}

/** SMTP delivery. Locally this is Mailpit (web inbox on :8025); in production, a provider. */
@Injectable()
export class SmtpEmailSender extends EmailSender implements OnModuleDestroy {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.from = config.get('MAIL_FROM', { infer: true });
    this.transporter = nodemailer.createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure: false,
      // Fail fast: a hung SMTP server must not block a worker slot for long
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      messageId: `<${message.idempotencyKey}@fena.local>`,
      headers: { 'X-Idempotency-Key': message.idempotencyKey },
    });
  }

  onModuleDestroy() {
    this.transporter.close();
  }
}

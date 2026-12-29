import nodemailer, { type Transporter } from "nodemailer";

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];

  async send(msg: MailMessage): Promise<void> {
    this.sent.push(msg);
  }
}

/** Durée d'un envoi, au plus : sans elle, un serveur muet le retiendrait sans fin. */
export const SEND_DEADLINE_MS = 60_000;

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(
    smtpUrl: string,
    private readonly from = "Sprint Planner <no-reply@sprint-planner.local>",
    private readonly deadlineMs = SEND_DEADLINE_MS,
  ) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }

  async send(msg: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      ...msg,
      signal: AbortSignal.timeout(this.deadlineMs),
    });
  }
}

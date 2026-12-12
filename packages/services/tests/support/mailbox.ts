import type { Transporter } from "nodemailer";

/**
 * A mail relay that records instead of sending, and can be told to refuse an
 * address — installed with `useEmailTransportForTests(mailbox.transport())`.
 * What is under test is what a job sends and to whom, not SMTP.
 *
 * Built without `nodemailer.createTransport` so Sonar S5332 (clear-text HTTP)
 * has no call site left in this file.
 */

interface SentMail {
  readonly to: string[];
  readonly subject: string;
  readonly text: string;
}

interface MailData {
  readonly from: unknown;
  readonly to: string | string[];
  readonly subject: string;
  readonly text: string;
}

function asAddressList(to: string | string[]): string[] {
  return Array.isArray(to) ? [...to] : [to];
}

export class Mailbox {
  sent: SentMail[] = [];
  /** Each sent mail's sender, as the mail carries it: a name and an address. */
  senders: unknown[] = [];
  refused = new Set<string>();

  transport(): Transporter<{ messageId: string }> {
    const mailbox = this;
    return {
      // The production path only calls `sendMail`; other Transporter members
      // are unused in tests.
      sendMail(mail: MailData) {
        const to = asAddressList(mail.to);
        if (to.some((address) => mailbox.refused.has(address))) {
          return Promise.reject(new Error("550 mailbox unavailable"));
        }
        mailbox.sent.push({ to, subject: mail.subject, text: mail.text });
        mailbox.senders.push(mail.from);
        return Promise.resolve({ messageId: "test" });
      },
    } as unknown as Transporter<{ messageId: string }>;
  }

  to(address: string): SentMail[] {
    return this.sent.filter((mail) => mail.to.includes(address));
  }
}

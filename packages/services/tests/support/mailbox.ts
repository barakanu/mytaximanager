import nodemailer from "nodemailer";

/**
 * A mail relay that records instead of sending, and can be told to refuse an
 * address — installed with `useEmailTransportForTests(mailbox.transport())`.
 * What is under test is what a job sends and to whom, not SMTP.
 */

interface SentMail {
  readonly to: string[];
  readonly subject: string;
  readonly text: string;
}

export class Mailbox {
  sent: SentMail[] = [];
  /** Each sent mail's sender, as the mail carries it: a name and an address. */
  senders: unknown[] = [];
  refused = new Set<string>();

  transport() {
    // In-memory fake: no network. S5332 maps createTransport to clear-text HTTP
    // and is ignored for this file in `.sonarcloud.properties`.
    // NOSONAR typescript:S5332
    return nodemailer.createTransport<{ messageId: string }>({
      name: "test-mailbox",
      version: "1",
      send: (mail, callback) => {
        const data = mail.data as { from: unknown; to: string[]; subject: string; text: string };
        const to = [...data.to];
        if (to.some((address) => this.refused.has(address))) {
          callback(new Error("550 mailbox unavailable"), undefined);
          return;
        }
        this.sent.push({ to, subject: data.subject, text: data.text });
        this.senders.push(data.from);
        callback(null, { messageId: "test" });
      },
    });
  }

  to(address: string): SentMail[] {
    return this.sent.filter((mail) => mail.to.includes(address));
  }
}

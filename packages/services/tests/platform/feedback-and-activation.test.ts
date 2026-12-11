import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterFleet } from "@mtm/database";
import { LEGACY_FLEET_ID } from "@mtm/domain";
import {
  accountNotices,
  markAccountNoticeRead,
  recordAccountNotice,
  unreadAccountNoticeCount,
} from "../../src/notifications/account-notices";
import { platformActivation } from "../../src/platform/activation";
import { platformFeedback, submitProductFeedback } from "../../src/platform/feedback";
import {
  resetEmailTransportForTests,
  useEmailTransportForTests,
} from "../../src/notifications/email";
import {
  createManager,
  createPartner,
  createPlatformOperator,
  db,
  resetDatabase,
  setPlatformProfile,
} from "../support/helpers";
import { Mailbox } from "../support/mailbox";

/**
 * A manager's note reaches the operator's list, and the console counts how
 * far fleets have got from the books themselves.
 */

let mailbox: Mailbox;

beforeEach(async () => {
  await resetDatabase();
  mailbox = new Mailbox();
  vi.stubEnv("SMTP_HOST", "smtp.example.test");
  await setPlatformProfile({ notifyEmail: "operator@example.test" });
  vi.stubEnv("APP_URL", "https://books.example.test");
  useEmailTransportForTests(mailbox.transport());
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEmailTransportForTests();
});

describe("submitProductFeedback", () => {
  it("keeps the note and tells the operator", async () => {
    const manager = await createManager();
    enterFleet(LEGACY_FLEET_ID);
    await submitProductFeedback(
      { id: manager.id, fleetId: LEGACY_FLEET_ID, role: "MANAGER" },
      "The queue badge stays after the day is sent.",
    );
    const operator = await createPlatformOperator();
    const notes = await platformFeedback(operator.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      authorName: manager.name,
      body: "The queue badge stays after the day is sent.",
    });
    expect(mailbox.to("operator@example.test")[0]!.text).toContain("queue badge");
  });

  it("refuses a partner", async () => {
    const partner = await createPartner();
    enterFleet(LEGACY_FLEET_ID);
    await expect(
      submitProductFeedback(
        { id: partner.id, fleetId: LEGACY_FLEET_ID, role: "PARTNER" },
        "I would like a button.",
      ),
    ).rejects.toMatchObject({ code: "NOT_AUTHORISED" });
    expect(await db.productFeedback.count()).toBe(0);
  });
});

describe("account notices", () => {
  it("records a fact once and lets its holder mark it read", async () => {
    const manager = await createManager();
    const draft = {
      userId: manager.id,
      kind: "trialEnding" as const,
      dedupeKey: `billing:test:${manager.id}:trialEnding:2026-10-17`,
      href: "/billing",
      days: 3,
    };
    await recordAccountNotice(draft);
    await recordAccountNotice(draft);
    expect(await unreadAccountNoticeCount(manager.id)).toBe(1);
    const [notice] = await accountNotices(manager.id);
    expect(notice).toMatchObject({ kind: "trialEnding", days: 3, readAt: null });
    await markAccountNoticeRead({ id: manager.id }, notice!.id);
    expect(await unreadAccountNoticeCount(manager.id)).toBe(0);
  });
});

describe("platformActivation", () => {
  it("counts fleets from the books", async () => {
    const operator = await createPlatformOperator();
    const activation = await platformActivation(operator.id);
    expect(activation.opened).toBeGreaterThan(0);
    expect(activation.paidOnce).toBe(0);
    expect(activation.lastEntryAt === null || activation.lastEntryAt instanceof Date).toBe(true);
  });

  it("refuses anyone who is not an operator", async () => {
    const manager = await createManager();
    await expect(platformActivation(manager.id)).rejects.toMatchObject({
      code: "NOT_AUTHORISED",
    });
  });
});

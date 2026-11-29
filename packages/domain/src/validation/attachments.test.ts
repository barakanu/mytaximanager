import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_SUBJECT_FIELDS,
  attachmentRequestSchema,
  attachmentSubjectSchema,
} from "./attachments";

const EXPENSE = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";
const DRIVER = "0192f3a4-5b6c-7d8e-9f01-23456789abce";

describe("the record a photograph documents", () => {
  it("is one record, never none and never two", () => {
    expect(attachmentSubjectSchema.safeParse({ expenseId: EXPENSE }).success).toBe(true);
    expect(attachmentSubjectSchema.safeParse({}).success).toBe(false);
    expect(
      attachmentSubjectSchema.safeParse({ expenseId: EXPENSE, driverId: DRIVER }).success,
    ).toBe(false);
  });

  it("is named by the same columns in a query string as in a body", () => {
    expect([...ATTACHMENT_SUBJECT_FIELDS].sort()).toEqual(
      ["contributionId", "driverId", "expenseId", "logEntryId", "motorcycleId", "revenueId"].sort(),
    );
  });
});

describe("an upload's two bodies", () => {
  it("asks for a ticket for an accepted type, within the size, on a day", () => {
    const parsed = attachmentRequestSchema.safeParse({
      intent: "ticket",
      contentType: "image/jpeg",
      sizeBytes: 120_000,
      day: "2026-09-21",
    });
    expect(parsed.success && parsed.data).toEqual({
      intent: "ticket",
      contentType: "image/jpeg",
      sizeBytes: 120_000,
      day: "2026-09-21",
    });
  });

  it("refuses a type nobody photographs and a size beyond the limit", () => {
    const ticket = { intent: "ticket", contentType: "image/jpeg", sizeBytes: 1 };
    expect(attachmentRequestSchema.safeParse({ ...ticket, contentType: "text/html" }).success).toBe(
      false,
    );
    expect(
      attachmentRequestSchema.safeParse({ ...ticket, sizeBytes: Number.MAX_SAFE_INTEGER }).success,
    ).toBe(false);
  });

  it("confirms what arrived for one record, and drops a file name it will not keep", () => {
    const parsed = attachmentRequestSchema.safeParse({
      intent: "confirm",
      clientMutationId: EXPENSE,
      objectKey: "uploads/receipt.jpg",
      subject: { expenseId: EXPENSE },
      fileName: "IMG_0001.jpg",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && "fileName" in parsed.data).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  fleetChoiceSchema,
  fleetProfileSchema,
  invitationSchema,
  invitedAccountSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  paymentDeclarationSchema,
  paymentFiguresSchema,
  paymentRefusalSchema,
  platformProfileSchema,
  signupSchema,
  trialExtensionSchema,
} from "./index";

const PASSWORD = "correct-horse-battery-staple";
const TOKEN = "a".repeat(43);

function refusal(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return Object.fromEntries(
    (result.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]),
  );
}

describe("opening a fleet", () => {
  const signup = {
    fleetName: " Ada's cabs ",
    timeZone: "Africa/Abidjan",
    currencyCode: "xof",
    contactPhone: "",
    name: "Ada",
    username: "Ada",
    email: "Ada@Example.test",
    password: PASSWORD,
  };

  it("reads the fleet's choices and its manager, tidied", () => {
    expect(signupSchema.parse(signup)).toEqual({
      fleetName: "Ada's cabs",
      timeZone: "Africa/Abidjan",
      currencyCode: "XOF",
      contactPhone: null,
      name: "Ada",
      username: "ada",
      email: "ada@example.test",
      password: PASSWORD,
    });
  });

  it("takes no handle: the address signs in", () => {
    expect(signupSchema.parse({ ...signup, username: undefined }).username).toBeUndefined();
    expect(signupSchema.parse({ ...signup, username: null }).username).toBeNull();
  });

  it("asks for an address, a fleet name, a currency code and a strong password", () => {
    const result = signupSchema.safeParse({
      ...signup,
      email: "",
      fleetName: " ",
      currencyCode: "FRANCS",
      password: "short",
    });
    expect(refusal(result)).toMatchObject({
      email: "validation.invalidEmail",
      fleetName: "common.requiredField",
      currencyCode: "validation.currencyCodeFormat",
      password: expect.stringMatching(/^validation\.password/),
    });
  });

  it("keeps a contact telephone short", () => {
    expect(fleetChoiceSchema.safeParse({ ...signup, contactPhone: "9".repeat(41) }).success).toBe(
      false,
    );
    expect(fleetChoiceSchema.parse({ ...signup, contactPhone: " +000 1 " }).contactPhone).toBe(
      "+000 1",
    );
  });

  it("renames a fleet, and refuses a blank name", () => {
    expect(
      fleetProfileSchema.parse({ name: " New ", contactPhone: null, billingAddress: "  " }),
    ).toEqual({
      name: "New",
      contactPhone: null,
      billingAddress: null,
    });
    expect(
      fleetProfileSchema.parse({
        name: "New",
        contactPhone: null,
        billingAddress: " BP 12\nAbidjan ",
      }).billingAddress,
    ).toBe("BP 12\nAbidjan");
    expect(fleetProfileSchema.safeParse({ name: "   " }).success).toBe(false);
  });
});

describe("a forgotten password", () => {
  it("takes an identifier, and a new password through a link", () => {
    expect(passwordResetRequestSchema.parse({ identifier: " ada " })).toEqual({
      identifier: "ada",
    });
    expect(refusal(passwordResetRequestSchema.safeParse({ identifier: " " }))).toEqual({
      identifier: "validation.identifierRequired",
    });
    expect(passwordResetSchema.safeParse({ token: TOKEN, password: PASSWORD }).success).toBe(true);
    expect(passwordResetSchema.safeParse({ token: "short", password: PASSWORD }).success).toBe(
      false,
    );
    expect(
      refusal(passwordResetSchema.safeParse({ token: TOKEN, password: "password1234" })),
    ).toEqual({
      password: "validation.passwordGuessable",
    });
  });
});

describe("an invitation", () => {
  it("offers a role that exists", () => {
    expect(invitationSchema.parse({ role: "PARTNER" })).toEqual({ role: "PARTNER" });
    expect(invitationSchema.safeParse({ role: "OWNER" }).success).toBe(false);
  });

  it("opens an account with an optional address", () => {
    expect(
      invitedAccountSchema.parse({
        token: TOKEN,
        name: "Grace",
        username: "Grace",
        password: PASSWORD,
      }),
    ).toMatchObject({ username: "grace" });
    expect(
      invitedAccountSchema.safeParse({
        token: TOKEN,
        name: "Grace",
        username: "g",
        email: "not-an-address",
        password: PASSWORD,
      }).success,
    ).toBe(false);
  });
});

describe("a payment", () => {
  const declaration = {
    method: "MOBILE_MONEY",
    amount: 5000,
    months: 1,
    paidOn: "2026-10-15",
    payerReference: " TX-1 ",
  };

  it("is declared with a method, an amount, a length and a day", () => {
    expect(paymentDeclarationSchema.parse(declaration)).toEqual({
      ...declaration,
      payerReference: "TX-1",
    });
    expect(
      paymentDeclarationSchema.parse({ ...declaration, payerReference: "" }).payerReference,
    ).toBeNull();
    expect(
      refusal(
        paymentDeclarationSchema.safeParse({
          ...declaration,
          method: "CHEQUE",
          amount: 0,
          months: 37,
          paidOn: "15/10/2026",
        }),
      ),
    ).toMatchObject({
      amount: "validation.amountPositive",
      months: "billing.monthsRange",
      paidOn: "validation.dateFormat",
    });
  });

  it("is confirmed with a plan and an optional note", () => {
    expect(paymentFiguresSchema.parse({ ...declaration, plan: "PRO", note: "" })).toMatchObject({
      plan: "PRO",
      note: null,
    });
    expect(paymentFiguresSchema.safeParse({ ...declaration, plan: "GOLD" }).success).toBe(false);
  });

  it("is refused or voided with a reason", () => {
    const paymentId = "01a14b9c-0000-7000-8000-000000000001";
    expect(paymentRefusalSchema.parse({ paymentId, note: " gone " })).toEqual({
      paymentId,
      note: "gone",
    });
    expect(refusal(paymentRefusalSchema.safeParse({ paymentId, note: " " }))).toEqual({
      note: "common.requiredField",
    });
  });
});

describe("a trial's extension", () => {
  it("is a whole number of days within the bound", () => {
    expect(trialExtensionSchema.parse({ days: 14 })).toEqual({ days: 14 });
    for (const days of [0, 91, 1.5]) {
      expect(refusal(trialExtensionSchema.safeParse({ days }))).toEqual({
        days: "billing.extensionRange",
      });
    }
  });
});

describe("platformProfileSchema", () => {
  const form = {
    paymentMobileMoney: " Wave · +000 00 ",
    paymentIban: "",
    supportEmail: " Help@Example.Test ",
    vatRegime: "standard",
    vatRatePercent: "18",
  };

  it("trims what was typed, lowers an address, and keeps an empty field as nothing", () => {
    expect(platformProfileSchema.parse(form)).toMatchObject({
      paymentMobileMoney: "Wave · +000 00",
      paymentIban: null,
      paymentAccountName: null,
      supportEmail: "help@example.test",
      notifyEmail: null,
      vatRegime: "standard",
      vatRatePercent: 18,
    });
  });

  it("refuses an address that is not one, a regime it does not know and a rate past 100", () => {
    const refused = (overrides: Record<string, string>) =>
      platformProfileSchema.safeParse({ ...form, ...overrides }).error?.issues[0]?.message;
    expect(refused({ legalEmail: "not an address" })).toBe("validation.invalidEmail");
    expect(refused({ vatRegime: "none" })).toBeDefined();
    expect(refused({ vatRatePercent: "120" })).toBe("validation.wholeNumber");
    expect(refused({ legalSiret: "x".repeat(41) })).toBe("validation.textTooLong");
  });
});

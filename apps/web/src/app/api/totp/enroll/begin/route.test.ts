import { beforeEach, describe, expect, it, vi } from "vitest";
import * as services from "@mtm/services";
import { readSignedInSession } from "@/lib/session";
import { POST } from "./route";
import { signedIn } from "@/test/accounts";

vi.mock("@/lib/session", () => ({ readSignedInSession: vi.fn() }));
vi.mock("@/features/auth/totp-qr", () => ({
  totpQrSvg: (uri: string) => `<svg data-uri="${uri}" />`,
}));
vi.mock("@mtm/services", async (importOriginal) => ({
  describeFailure: (await importOriginal<typeof services>()).describeFailure,
  beginTotpEnrollment: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(readSignedInSession).mockReset();
  vi.mocked(services.beginTotpEnrollment).mockReset();
  vi.mocked(readSignedInSession).mockResolvedValue(signedIn("MANAGER"));
  vi.mocked(services.beginTotpEnrollment).mockResolvedValue({
    secretBase32: "MFRGGZDFMZTWQ2LK",
    otpauthUri: "otpauth://totp/Example:user?secret=MFRGGZDFMZTWQ2LK",
  });
});

describe("POST /api/totp/enroll/begin", () => {
  it("returns the secret and a QR for a signed-in session", async () => {
    const response = await POST();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      secretBase32: "MFRGGZDFMZTWQ2LK",
      qrSvg: expect.stringContaining("<svg"),
    });
  });

  it("allows a session that still owes MFA enrollment", async () => {
    vi.mocked(readSignedInSession).mockResolvedValue({
      ...signedIn("MANAGER"),
      mustEnrollMfa: true,
    });
    const response = await POST();
    expect(response.status).toBe(200);
    expect(services.beginTotpEnrollment).toHaveBeenCalled();
  });

  it("refuses nobody and a temporary password", async () => {
    vi.mocked(readSignedInSession).mockResolvedValue(null);
    expect((await POST()).status).toBe(401);

    vi.mocked(readSignedInSession).mockResolvedValue({
      ...signedIn("MANAGER"),
      mustChangePassword: true,
    });
    expect((await POST()).status).toBe(401);
    expect(services.beginTotpEnrollment).not.toHaveBeenCalled();
  });
});

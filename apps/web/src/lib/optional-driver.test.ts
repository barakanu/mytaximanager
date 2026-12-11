import { beforeEach, describe, expect, it, vi } from "vitest";
import { credentialCheckBusy, notFound } from "@mtm/domain/errors";
import { toBusinessDay } from "@mtm/domain";
import * as services from "@mtm/services";
import { optionalDriver } from "./optional-driver";

vi.mock("@mtm/services", async (importOriginal) => {
  const actual = await importOriginal<typeof services>();
  return { ...actual, getDriver: vi.fn() };
});

const DAY = toBusinessDay("2026-09-27");
const ID = "01995f5e-7c0a-7c0a-8000-000000000001";

beforeEach(() => {
  vi.mocked(services.getDriver).mockReset();
});

describe("optionalDriver", () => {
  it("returns the driver the books know", async () => {
    const driver = { id: ID, name: "Ada" } as Awaited<ReturnType<typeof services.getDriver>>;
    vi.mocked(services.getDriver).mockResolvedValueOnce(driver);
    await expect(optionalDriver(ID, DAY)).resolves.toBe(driver);
  });

  it("returns null when nobody has that id", async () => {
    vi.mocked(services.getDriver).mockRejectedValueOnce(notFound("driver.one"));
    await expect(optionalDriver(ID, DAY)).resolves.toBeNull();
  });

  it("lets any other refusal through", async () => {
    vi.mocked(services.getDriver).mockRejectedValueOnce(credentialCheckBusy());
    await expect(optionalDriver(ID, DAY)).rejects.toMatchObject({ status: 503 });
  });
});

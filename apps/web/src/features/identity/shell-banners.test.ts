import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NoticesBanner } from "./notices-banner";
import { SetupNextBanner } from "./setup-next-banner";

const { progress, nextStep, unread, pathname } = vi.hoisted(() => ({
  progress: vi.fn(),
  nextStep: vi.fn(),
  unread: vi.fn(),
  pathname: vi.fn((): string | null => "/today"),
}));

vi.mock("next/navigation", () => ({ usePathname: () => pathname() }));

vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`,
}));

vi.mock("@mtm/services", () => ({
  fleetSetupProgress: (...args: unknown[]) => progress(...args),
  nextRequiredSetupStep: (...args: unknown[]) => nextStep(...args),
  unreadAccountNoticeCount: (...args: unknown[]) => unread(...args),
}));

const fleetId = "fleet-1";
const userId = "user-1";

beforeEach(() => {
  progress.mockReset();
  nextStep.mockReset();
  unread.mockReset();
});

describe("the setup banner", () => {
  it("stays quiet for a partner and for a fleet whose required steps are done", async () => {
    await expect(SetupNextBanner({ fleetId, userId, role: "PARTNER" })).resolves.toBeNull();
    expect(progress).not.toHaveBeenCalled();

    progress.mockResolvedValue({});
    nextStep.mockReturnValue(null);
    await expect(SetupNextBanner({ fleetId, userId, role: "MANAGER" })).resolves.toBeNull();
  });

  it("names the next required step and the page that records it", async () => {
    progress.mockResolvedValue({});
    for (const [step, href, line] of [
      ["operation", "/settings/operation?from=setup", "setupShellOperation"],
      ["motorcycle", "/fleet/new?from=setup", "setupShellMotorcycle"],
      ["driver", "/drivers/new?from=setup", "setupShellDriver"],
    ] as const) {
      nextStep.mockReturnValue(step);
      const view = await SetupNextBanner({ fleetId, userId, role: "MANAGER_PARTNER" });
      const html = renderToStaticMarkup(view);
      expect(html).toContain(line);
      expect(html).toContain(href);
    }
  });

  it("is not said again on the checklist, nor on the page it leads to", async () => {
    progress.mockResolvedValue({});
    nextStep.mockReturnValue("motorcycle");
    const view = await SetupNextBanner({ fleetId, userId, role: "MANAGER" });
    for (const [path, shown] of [
      ["/settings/setup", false],
      ["/fleet/new", false],
      ["/fleet", true],
      ["/today", true],
    ] as const) {
      pathname.mockReturnValue(path);
      expect(renderToStaticMarkup(view).includes("setupShellMotorcycle"), path).toBe(shown);
    }
  });
});

describe("the notices banner", () => {
  it("stays quiet when every notice is read, and counts the ones that are not", async () => {
    unread.mockResolvedValue(0);
    await expect(NoticesBanner({ userId })).resolves.toBeNull();

    unread.mockResolvedValue(2);
    const html = renderToStaticMarkup(await NoticesBanner({ userId }));
    expect(html).toContain("unread:2");
    expect(html).toContain('href="/notices"');
  });
});

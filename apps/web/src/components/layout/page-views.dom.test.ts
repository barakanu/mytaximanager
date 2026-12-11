import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePathname, useSearchParams } from "next/navigation";
import { render, unmountAll } from "@/test/render";
import { PageViews } from "./page-views";

/**
 * When a view is counted: on arriving at a screen, once, from the browser.
 *
 * A server render — which is all a `<Link>` prefetch is — mounts nothing and
 * runs no effect, so what is left to prove here is that a mounted page counts
 * itself once per screen, and again only when the screen changes.
 */

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

const sent = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.mocked(useSearchParams).mockReturnValue(
    new URLSearchParams() as ReturnType<typeof useSearchParams>,
  );
  sent.mockReset();
  sent.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", sent);
});

afterEach(unmountAll);

function pathsSent(): unknown[] {
  return sent.mock.calls.map(([, init]) => JSON.parse(String(init.body)).path);
}

describe("PageViews", () => {
  it("counts the screen once on arrival, and each screen navigated to after it", async () => {
    vi.mocked(usePathname).mockReturnValue("/dashboard");
    const view = await render(createElement(PageViews));
    expect(pathsSent()).toEqual(["/dashboard"]);

    await view.rerender(createElement(PageViews));
    expect(pathsSent()).toEqual(["/dashboard"]);

    vi.mocked(usePathname).mockReturnValue("/week");
    await view.rerender(createElement(PageViews));
    expect(pathsSent()).toEqual(["/dashboard", "/week"]);
    expect(sent.mock.calls[0]?.[0]).toBe("/api/page-view");
    expect(sent.mock.calls[0]?.[1]).toMatchObject({ method: "POST", keepalive: true });
  });

  it("sends other dates on the same screen as the same screen, and a new screen as an arrival", async () => {
    vi.mocked(usePathname).mockReturnValue("/cashbook");
    const view = await render(createElement(PageViews));

    vi.mocked(useSearchParams).mockReturnValue(
      new URLSearchParams("from=2026-10-01") as ReturnType<typeof useSearchParams>,
    );
    await view.rerender(createElement(PageViews));

    vi.mocked(usePathname).mockReturnValue("/week");
    await view.rerender(createElement(PageViews));

    expect(sent.mock.calls.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
      { path: "/cashbook" },
      { path: "/cashbook", query: "from=2026-10-01", sameScreen: true },
      { path: "/week", query: "from=2026-10-01" },
    ]);
  });

  it("lets a view the network lost go, without an error to anybody", async () => {
    sent.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.mocked(usePathname).mockReturnValue("/today");
    await expect(render(createElement(PageViews))).resolves.toBeDefined();
    expect(pathsSent()).toEqual(["/today"]);
  });
});

import { expect, test } from "./support/test";

/**
 * The readiness probe.
 *
 * The body is deliberately just `ok`: naming which dependencies are up, on an
 * endpoint that needs no session, tells an unwelcome reader where to push. The
 * status code carries the verdict, and that is what a container runtime reads.
 */
test("health endpoint is up, and says nothing else", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ ok: true });
  // A cached 200 would keep traffic going to an instance that had already lost
  // the database, which is the one thing this endpoint exists to prevent.
  expect(response.headers()["cache-control"]).toContain("no-store");
});

test("liveness answers without touching the database", async ({ request }) => {
  const response = await request.get("/api/health/live");

  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ ok: true });
  expect(response.headers()["cache-control"]).toContain("no-store");
});

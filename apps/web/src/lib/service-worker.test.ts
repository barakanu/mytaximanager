import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { WORKER_MESSAGES } from "./offline/kept-pages";

/**
 * The service worker, run as the browser runs it.
 *
 * `public/sw.js` is hand-written and shipped verbatim, so nothing else in the
 * build would notice if it stopped working. What it decides is not cosmetic: it
 * chooses whether a phone on a weak connection re-downloads the whole bundle on
 * every page view, and how much of a year's dead JavaScript it keeps.
 *
 * The script is evaluated in a `vm` context with a stand-in `self` and a
 * stand-in Cache Storage, and its listeners are then fired by hand.
 */

const source = readFileSync(fileURLToPath(new URL("../../public/sw.js", import.meta.url)), "utf8");

/**
 * What the worker reads off a request, and nothing more.
 *
 * A real `Request` cannot be constructed with `mode: "navigate"` — the spec
 * reserves that for the browser — and the worker's first branch is exactly the
 * one that decision reaches.
 */
interface WorkerRequest {
  readonly method: string;
  readonly url: string;
  readonly mode: string;
  readonly headers?: Headers;
}

interface FetchEvent {
  request: WorkerRequest;
  respondWith: (value: Promise<Response> | Response) => void;
  waitUntil: (value: Promise<unknown>) => void;
}

/** What a page's `postMessage` reaches the worker as. */
interface MessageFromAPage {
  data: unknown;
  origin: string;
  source: unknown;
  ports?: { postMessage: (message: unknown) => void }[];
  waitUntil: (value: Promise<unknown>) => void;
}

/** The Cache API takes a request or a bare URL; both name the same entry. */
function cacheKey(request: WorkerRequest | string): string {
  return new URL(typeof request === "string" ? request : request.url, ORIGIN).toString();
}

class FakeCache {
  readonly entries = new Map<string, Response>();

  match(request: WorkerRequest | string): Promise<Response | undefined> {
    // A fresh response on every match, as the Cache API gives: a body can only
    // be read once.
    return Promise.resolve(this.entries.get(cacheKey(request))?.clone());
  }

  put(request: WorkerRequest | string, response: Response): Promise<void> {
    // Re-inserting must move the key to the end, as the Cache API does.
    const key = cacheKey(request);
    this.entries.delete(key);
    this.entries.set(key, response);
    return Promise.resolve();
  }

  addAll(urls: string[]): Promise<void> {
    for (const url of urls) this.entries.set(cacheKey(url), new Response("the offline page"));
    return Promise.resolve();
  }

  keys(): Promise<WorkerRequest[]> {
    return Promise.resolve(
      [...this.entries.keys()].map((url) => ({ method: "GET", url, mode: "no-cors" })),
    );
  }

  delete(request: WorkerRequest | string): Promise<boolean> {
    return Promise.resolve(this.entries.delete(cacheKey(request)));
  }
}

const ORIGIN = "https://fleet.example";

let caches: Map<string, FakeCache>;
let listeners: Map<string, (event: FetchEvent) => void>;
let fetched: string[];
let respond: (url: string, body?: string, ok?: boolean) => Response;
let shown: { title: string; options: Record<string, unknown> }[];
/** The worker's own global scope, to read what it declares. */
let scope: ReturnType<typeof createContext>;

function load(): void {
  caches = new Map();
  listeners = new Map();
  fetched = [];
  shown = [];
  // The offline page answers with a body the tests can recognise; everything
  // else answers with its own URL.
  respond = (url, body = url.endsWith("/offline") ? "the offline page" : url, ok = true) =>
    new Response(body, { status: ok ? 200 : 503, headers: { "x-url": url } });

  const cacheStorage = {
    open: (name: string) => {
      const existing = caches.get(name) ?? new FakeCache();
      caches.set(name, existing);
      return Promise.resolve(existing);
    },
    keys: () => Promise.resolve([...caches.keys()]),
    delete: (name: string) => Promise.resolve(caches.delete(name)),
  };

  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, listener: (event: FetchEvent) => void) => {
      listeners.set(type, listener);
    },
    skipWaiting: () => undefined,
    clients: { claim: () => Promise.resolve() },
    registration: {
      showNotification: (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
  };

  const context = createContext({
    self,
    caches: cacheStorage,
    URL,
    Response,
    Promise,
    fetch: (request: WorkerRequest | string) => {
      const url = typeof request === "string" ? request : request.url;
      fetched.push(url);
      // A network failure is a rejected promise, never a synchronous throw.
      return Promise.resolve().then(() => respond(url));
    },
  });
  runInContext(source, context);
  scope = context;
}

/** Fires the fetch listener and resolves what it answered with. */
async function get(path: string, mode = "no-cors"): Promise<Response | undefined> {
  const listener = listeners.get("fetch");
  if (!listener) throw new Error("the worker registered no fetch listener");

  const request: WorkerRequest = {
    method: "GET",
    url: new URL(path, ORIGIN).toString(),
    mode,
  };
  let answered: Promise<Response> | Response | undefined;
  const pending: Promise<unknown>[] = [];

  listener({
    request,
    respondWith: (value) => {
      answered = value;
    },
    waitUntil: (value) => {
      pending.push(value);
    },
  });

  const response = answered === undefined ? undefined : await answered;
  await Promise.all(pending);
  return response;
}

function runtimeCache(): FakeCache {
  const entry = [...caches.entries()].find(([name]) => name.startsWith("mtm-runtime-"));
  if (!entry) throw new Error("the worker opened no runtime cache");
  return entry[1];
}

beforeEach(load);

describe("a build asset, whose URL already names its contents", () => {
  const ASSET = "/_next/static/chunks/4f2a1c.js";

  it("is fetched once and never revalidated", async () => {
    await get(ASSET);
    await get(ASSET);
    await get(ASSET);

    expect(fetched).toEqual([`${ORIGIN}${ASSET}`]);
  });

  it("is held even though the worker answered before the put finished", async () => {
    await get(ASSET);
    expect(runtimeCache().entries.has(`${ORIGIN}${ASSET}`)).toBe(true);
  });

  it("is not stored when the server refused it", async () => {
    respond = (url) => new Response("no", { status: 503, headers: { "x-url": url } });
    await get(ASSET);
    expect(runtimeCache().entries.size).toBe(0);
  });
});

describe("the runtime cache", () => {
  it("stops growing, so a year of deployments is not a year of dead bundles", async () => {
    for (let i = 0; i < 200; i += 1) await get(`/_next/static/chunks/${i}.js`);

    const held = runtimeCache().entries;
    expect(held.size).toBeLessThanOrEqual(120);
    // What goes is what was fetched longest ago, which for a content-hashed
    // file is what nothing references any more.
    expect(held.has(`${ORIGIN}/_next/static/chunks/0.js`)).toBe(false);
    expect(held.has(`${ORIGIN}/_next/static/chunks/199.js`)).toBe(true);
  });
});

describe("everything else on this origin", () => {
  const MUTABLE = "/manifest.webmanifest";

  it("is answered from the cache and refreshed behind it", async () => {
    await get(MUTABLE);
    expect(fetched).toHaveLength(1);

    const second = await get(MUTABLE);
    expect(await second?.text()).toBe(`${ORIGIN}${MUTABLE}`);
    // The second read was served from the cache, and the network was still
    // asked so the next one is current.
    expect(fetched).toHaveLength(2);
  });
});

describe("what the worker refuses to touch", () => {
  it("leaves the data endpoints alone: a stale balance is worse than an error", async () => {
    expect(await get("/api/health")).toBeUndefined();
    expect(fetched).toHaveLength(0);
  });

  it("leaves page data alone, so a refresh after a write shows the write", async () => {
    expect(await get("/debts?_rsc=1x2y3")).toBeUndefined();
    expect(await get("/debts?_rsc=1x2y3")).toBeUndefined();
    expect(fetched).toHaveLength(0);
  });

  it("leaves a request carrying the router's RSC header alone", async () => {
    const listener = listeners.get("fetch");
    let answered: unknown;
    listener?.({
      request: {
        method: "GET",
        url: `${ORIGIN}/cashbook`,
        mode: "cors",
        headers: new Headers({ RSC: "1" }),
      } as WorkerRequest,
      respondWith: (value) => {
        answered = value;
      },
      waitUntil: () => undefined,
    });
    expect(answered).toBeUndefined();
  });

  it("leaves another origin alone", async () => {
    const listener = listeners.get("fetch");
    let answered: unknown;
    listener?.({
      request: { method: "GET", url: "https://elsewhere.example/thing.js", mode: "no-cors" },
      respondWith: (value) => {
        answered = value;
      },
      waitUntil: () => undefined,
    });
    expect(answered).toBeUndefined();
  });

  it("falls back to the offline page when a navigation cannot be answered", async () => {
    const install = listeners.get("install");
    const installed: Promise<unknown>[] = [];
    install?.({
      request: { method: "GET", url: ORIGIN, mode: "navigate" },
      respondWith: () => undefined,
      waitUntil: (value) => installed.push(value),
    });
    await Promise.all(installed);

    respond = () => {
      throw new Error("no network");
    };
    const response = await get("/dashboard", "navigate");
    expect(await response?.text()).toBe("the offline page");
  });
});

/** The mark the worker looks for in a day's page, read out of the worker itself. */
const ENTRY_MARK = /const ENTRY_MARK = '([^']+)';/.exec(source)?.[1] ?? "";

/** The day's page as a manager's session renders it: the entry screen, carrying its mark. */
const entryPage = (url: string) => `<div ${ENTRY_MARK}>day page for ${url}</div>`;

/** The same address as a partner's session renders it: the day to read, and no mark. */
const readOnlyDay = (url: string) =>
  new Response(`<div>the day to read, for ${url}</div>`, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

describe("the mark of the page that records", () => {
  it("is the one the entry screen renders on itself", () => {
    const screen = readFileSync(
      fileURLToPath(new URL("../features/today/day-entry.tsx", import.meta.url)),
      "utf8",
    );
    expect(ENTRY_MARK).not.toBe("");
    expect(screen).toContain(ENTRY_MARK);
  });

  it("is rendered by nothing a partner is shown in its place", () => {
    const reader = readFileSync(
      fileURLToPath(new URL("../features/today/day-read.tsx", import.meta.url)),
      "utf8",
    );
    expect(reader).not.toContain(ENTRY_MARK);
  });
});

describe("a start with no network", () => {
  const html = (url: string) =>
    new Response(entryPage(url), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });

  async function install(): Promise<void> {
    const listener = listeners.get("install");
    const installed: Promise<unknown>[] = [];
    listener?.({
      request: { method: "GET", url: ORIGIN, mode: "navigate" },
      respondWith: () => undefined,
      waitUntil: (value) => installed.push(value),
    });
    await Promise.all(installed);
    // What the install fetched — the shell — is not what these tests count.
    fetched = [];
  }

  const offline = () => {
    respond = () => {
      throw new Error("no network");
    };
  };

  it("keeps the day's page each time it loads, and answers with it offline", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    offline();
    const response = await get("/today", "navigate");
    expect(await response?.text()).toBe(entryPage(`${ORIGIN}/today`));
  });

  it("does not keep the day as a partner reads it: figures, and nothing to record", async () => {
    await install();
    respond = readOnlyDay;
    await get("/today", "navigate");

    offline();
    expect(await (await get("/today", "navigate"))?.text()).toBe("the offline page");
    // Nor is a start with no network sent to it.
    expect(await (await get("/", "navigate"))?.text()).toBe("the offline page");
  });

  it("holds on to the last page that could record when a later one cannot", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");
    // The entry screen failed to render behind a 200: the page has no mark.
    respond = readOnlyDay;
    await get("/today", "navigate");

    offline();
    const response = await get("/today", "navigate");
    expect(await response?.text()).toBe(entryPage(`${ORIGIN}/today`));
  });

  it("sends the start URL to the kept day's page when offline", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    offline();
    const response = await get("/", "navigate");
    expect(response?.status).toBe(302);
    expect(response?.headers.get("location")).toBe(`${ORIGIN}/today`);
  });

  it("never serves the kept page while the network answers", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    respond = (url) => new Response(`fresh ${url}`, { headers: { "content-type": "text/html" } });
    const response = await get("/today", "navigate");
    expect(await response?.text()).toBe(`fresh ${ORIGIN}/today`);
  });

  it("keeps nothing but the day's own page: not another day, not a redirect, not an error", async () => {
    await install();
    respond = html;
    await get("/today?day=2026-06-01", "navigate");
    respond = () =>
      new Response("error", { status: 500, headers: { "content-type": "text/html" } });
    await get("/today", "navigate");
    respond = () => {
      const redirected = new Response("sign in", { headers: { "content-type": "text/html" } });
      Object.defineProperty(redirected, "redirected", { value: true });
      return redirected;
    };
    await get("/today", "navigate");

    offline();
    expect(await (await get("/today", "navigate"))?.text()).toBe("the offline page");
    expect(await (await get("/", "navigate"))?.text()).toBe("the offline page");
  });

  it("answers another screen with the offline page, not with the day's", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    offline();
    expect(await (await get("/cashbook", "navigate"))?.text()).toBe("the offline page");
    expect(await (await get("/today?day=2026-06-01", "navigate"))?.text()).toBe("the offline page");
  });

  it("forgets the kept page when the sign-in screen asks", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    await message({ type: WORKER_MESSAGES.forgetPages });

    offline();
    expect(await (await get("/today", "navigate"))?.text()).toBe("the offline page");
  });

  it("spells every message exactly as the pages that send them do", () => {
    // The worker is a plain script and cannot import the pages' constants; a
    // message renamed on one side only would be ignored without a sound.
    const spelled: unknown = runInContext("MESSAGES", scope);
    expect(JSON.parse(JSON.stringify(spelled))).toEqual(WORKER_MESSAGES);
  });

  it("keeps the page when the asking did not come from a page of this application", async () => {
    await install();
    respond = html;
    await get("/today", "navigate");

    // A document on another origin cannot be allowed to empty the one cache a
    // start with no network depends on.
    await message({ type: WORKER_MESSAGES.forgetPages }, "https://not-the-fleet.example");

    offline();
    expect(await (await get("/today", "navigate"))?.text()).toBe(entryPage(`${ORIGIN}/today`));
  });
});

/**
 * Fires the message listener, as a page posting to the worker does.
 *
 * A real message says where it came from: `origin` is the sender's and
 * `source` the client that sent it, which is how the worker tells a page of
 * this application from anything else that can reach it. `from` is the sender's
 * origin, so a test can be something else.
 */
async function message(data: unknown, from = ORIGIN): Promise<void> {
  const listener = listeners.get("message") as unknown as
    ((event: MessageFromAPage) => void) | undefined;
  const pending: Promise<unknown>[] = [];
  listener?.({
    data,
    origin: from,
    source: { id: "a client of that origin" },
    waitUntil: (value) => pending.push(value),
  });
  await Promise.all(pending);
}

/**
 * Asks the worker something and collects what it posts back on the port the
 * page sent with the question, as the offline page does.
 */
async function ask(data: unknown): Promise<unknown[]> {
  const listener = listeners.get("message") as unknown as
    ((event: MessageFromAPage) => void) | undefined;
  const pending: Promise<unknown>[] = [];
  const answers: unknown[] = [];
  listener?.({
    data,
    origin: ORIGIN,
    source: { id: "the offline page" },
    ports: [{ postMessage: (answer) => answers.push(answer) }],
    waitUntil: (value) => pending.push(value),
  });
  await Promise.all(pending);
  return answers;
}

async function installShell(): Promise<void> {
  const listener = listeners.get("install");
  const installed: Promise<unknown>[] = [];
  listener?.({
    request: { method: "GET", url: ORIGIN, mode: "navigate" },
    respondWith: () => undefined,
    waitUntil: (value) => installed.push(value),
  });
  await Promise.all(installed);
  // What the install fetched — the shell — is not what these tests count.
  fetched = [];
}

function shellCache(): FakeCache {
  const entry = [...caches.entries()].find(([name]) => name.startsWith("mtm-shell-"));
  if (!entry) throw new Error("the worker opened no shell cache");
  return entry[1];
}

/** The offline page as the build renders it: assets named two ways. */
const OFFLINE_HTML =
  '<link rel="stylesheet" href="/_next/static/chunks/a1.css">' +
  '<script src="/_next/static/chunks/b2.js" async></script>' +
  '<script>self.__next_f.push([1,"[\\"static/chunks/c3.js\\",\\"static/chunks/b2.js\\"]"])</script>' +
  '<link rel="manifest" href="/manifest.webmanifest">';

describe("the shell kept at install", () => {
  it("holds the offline page and every build asset its HTML names, from either spelling", async () => {
    respond = (url) =>
      new Response(url.endsWith("/offline") ? OFFLINE_HTML : `asset ${url}`, {
        status: 200,
        headers: { "x-url": url },
      });
    await installShell();

    expect([...shellCache().entries.keys()].sort()).toEqual(
      [
        `${ORIGIN}/offline`,
        `${ORIGIN}/_next/static/chunks/a1.css`,
        `${ORIGIN}/_next/static/chunks/b2.js`,
        `${ORIGIN}/_next/static/chunks/c3.js`,
      ].sort(),
    );

    // And a chunk the runtime cache never saw is answered from the shell.
    noNetwork();
    const chunk = await get("/_next/static/chunks/c3.js");
    expect(await chunk?.text()).toBe(`asset ${ORIGIN}/_next/static/chunks/c3.js`);
  });

  it("installs without an asset that cannot be fetched, and drops what an older shell held", async () => {
    const shell = await new Promise<FakeCache>((resolve) => {
      const cacheStorageOpen = (name: string) => caches.get(name) ?? new FakeCache();
      const cache = cacheStorageOpen("mtm-shell-v7");
      caches.set("mtm-shell-v7", cache);
      resolve(cache);
    });
    await shell.put("/_next/static/chunks/old.js", new Response("from the last release"));

    respond = (url) => {
      if (url.endsWith("/c3.js")) throw new Error("no network for that one");
      return new Response(url.endsWith("/offline") ? OFFLINE_HTML : `asset ${url}`, {
        status: 200,
        headers: { "x-url": url },
      });
    };
    await installShell();

    const kept = [...shellCache().entries.keys()];
    expect(kept).toContain(`${ORIGIN}/offline`);
    expect(kept).toContain(`${ORIGIN}/_next/static/chunks/b2.js`);
    expect(kept).not.toContain(`${ORIGIN}/_next/static/chunks/c3.js`);
    expect(kept).not.toContain(`${ORIGIN}/_next/static/chunks/old.js`);
  });

  it("does not install when the offline page itself cannot be fetched", async () => {
    respond = (url) => new Response("no", { status: 503, headers: { "x-url": url } });
    await expect(installShell()).rejects.toThrow(/offline page/);
  });
});

const dayHtml = (url: string) =>
  new Response(entryPage(url), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const noNetwork = () => {
  respond = () => {
    throw new Error("no network");
  };
};

describe("the offline page's question", () => {
  it("is answered with whether the day's page is here, on the page's own port", async () => {
    await installShell();
    expect(await ask({ type: WORKER_MESSAGES.askKeptPages })).toEqual([
      { type: WORKER_MESSAGES.keptPages, dayKept: false },
    ]);

    respond = dayHtml;
    await get("/today", "navigate");
    expect(await ask({ type: WORKER_MESSAGES.askKeptPages })).toEqual([
      { type: WORKER_MESSAGES.keptPages, dayKept: true },
    ]);

    await message({ type: WORKER_MESSAGES.forgetPages });
    expect(await ask({ type: WORKER_MESSAGES.askKeptPages })).toEqual([
      { type: WORKER_MESSAGES.keptPages, dayKept: false },
    ]);
  });

  it("is not answered at all without a port to answer on", async () => {
    await installShell();
    // `message` sends no port: a question with nowhere to reply is dropped.
    await expect(message({ type: WORKER_MESSAGES.askKeptPages })).resolves.toBeUndefined();
  });
});

describe("the catch-up days, kept for the yard", () => {
  it("keeps the days the day's screen lists, and opens them with no network", async () => {
    await installShell();
    respond = dayHtml;
    await message({ type: WORKER_MESSAGES.keepDays, days: ["2026-09-10", "2026-09-11"] });
    expect(fetched).toEqual([`${ORIGIN}/today?day=2026-09-11`, `${ORIGIN}/today?day=2026-09-10`]);

    noNetwork();
    const response = await get("/today?day=2026-09-10", "navigate");
    expect(await response?.text()).toBe(entryPage(`${ORIGIN}/today?day=2026-09-10`));
    // A day nobody asked to keep still says it needs the network.
    expect(await (await get("/today?day=2026-09-09", "navigate"))?.text()).toBe("the offline page");
  });

  it("keeps a bounded number, the most recent, and fetches nothing kept a moment ago", async () => {
    respond = dayHtml;
    const days = Array.from(
      { length: 12 },
      (_, index) => `2026-08-${String(index + 1).padStart(2, "0")}`,
    );
    await message({ type: WORKER_MESSAGES.keepDays, days });
    expect(fetched).toHaveLength(7);
    expect(fetched).not.toContain(`${ORIGIN}/today?day=2026-08-01`);

    await message({ type: WORKER_MESSAGES.keepDays, days });
    expect(fetched).toHaveLength(7);
  });

  it("forgets a day once it is no longer listed: it has been caught up", async () => {
    await installShell();
    respond = dayHtml;
    await message({ type: WORKER_MESSAGES.keepDays, days: ["2026-09-10", "2026-09-11"] });
    await message({ type: WORKER_MESSAGES.keepDays, days: ["2026-09-11"] });

    noNetwork();
    expect(await (await get("/today?day=2026-09-10", "navigate"))?.text()).toBe("the offline page");
  });

  it("ignores what is not a day", async () => {
    respond = dayHtml;
    await message({ type: WORKER_MESSAGES.keepDays, days: ["../../api/export", 42, "2026-9-1"] });
    expect(fetched).toHaveLength(0);
  });

  it("keeps no day that comes back as a page to read", async () => {
    await installShell();
    respond = readOnlyDay;
    await message({ type: WORKER_MESSAGES.keepDays, days: ["2026-09-10"] });

    noNetwork();
    expect(await (await get("/today?day=2026-09-10", "navigate"))?.text()).toBe("the offline page");
  });
});

describe("a session the server has turned away", () => {
  it("forgets every kept page when a navigation is sent to sign in", async () => {
    await installShell();
    respond = dayHtml;
    await get("/today", "navigate");
    await message({ type: WORKER_MESSAGES.keepDays, days: ["2026-09-10"] });

    respond = () => {
      const redirected = new Response("sign in", { headers: { "content-type": "text/html" } });
      Object.defineProperty(redirected, "redirected", { value: true });
      Object.defineProperty(redirected, "url", { value: `${ORIGIN}/sign-in` });
      return redirected;
    };
    await get("/cashbook", "navigate");

    noNetwork();
    expect(await (await get("/today", "navigate"))?.text()).toBe("the offline page");
    expect(await (await get("/today?day=2026-09-10", "navigate"))?.text()).toBe("the offline page");
  });
});

describe("a reminder", () => {
  it("carries the application's icon and badge, and replaces the last one to the same place", async () => {
    const listener = listeners.get("push") as unknown as
      | ((event: {
          data: { json: () => unknown };
          waitUntil: (value: Promise<unknown>) => void;
        }) => void)
      | undefined;
    const pending: Promise<unknown>[] = [];
    const push = (payload: unknown) =>
      listener?.({ data: { json: () => payload }, waitUntil: (value) => pending.push(value) });

    push({ title: "Missing takings", body: "2 motorcycles", url: "/today" });
    push({ title: "Missing takings", body: "1 motorcycle", url: "https://elsewhere.example/" });
    await Promise.all(pending);

    expect(shown[0]?.options).toMatchObject({
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: "mtm:/today",
      renotify: true,
      data: { url: "/today" },
    });
    // A payload's address is never somewhere else.
    expect(shown[1]?.options).toMatchObject({ tag: "mtm:/", data: { url: "/" } });
  });
});

/**
 * Service worker.
 *
 * Its only job is to make the application open with no connection. Everything
 * that has to survive offline for real — the takings the manager types — lives
 * in the on-device queue, not in a cache, because a cache is allowed to be
 * evicted and those entries are not.
 *
 * One page is kept for a start with no network: the day's entry screen, as it
 * was last loaded with one. It is served only when the network cannot answer,
 * and the page itself notices when the day it was rendered for is over. Beside
 * it, the entry screens of the few most recent days still missing an entry, so
 * catching up on a missed day works from the yard too. The same address answers
 * a partner with the day to read and nothing to type; that page is never kept.
 *
 * Written by hand rather than generated: what it does fits on one screen, and a
 * cache nobody can read is a cache nobody can debug.
 */

// Bumped when what a cache may hold changes: v3 stopped storing page data, v4
// keeps the day's entry page for a start with no network, v5 the catch-up days'
// pages beside it, v6 only a page that records — dropping, with the old
// cache, a partner's read-only day that v5 had kept — and v7 the offline
// page's own scripts and styles beside it in the shell.
const VERSION = "v7";
const SHELL_CACHE = `mtm-shell-${VERSION}`;
const RUNTIME_CACHE = `mtm-runtime-${VERSION}`;
const PAGES_CACHE = `mtm-pages-${VERSION}`;

/** Served for a navigation the network cannot answer. */
const OFFLINE_URL = "/offline";

/** The application's icon beside a reminder, and its silhouette in the status bar. */
const NOTIFICATION_ICON = "/icons/icon-192.png";
const NOTIFICATION_BADGE = "/icons/badge-96.png";

/**
 * The page kept for a start with no network.
 *
 * Only the day's entry screen, and only as the manager's own session rendered
 * it: every other screen shows figures that would be read as current, and this
 * one exists to record, which the on-device queue makes safe offline.
 */
const DAY_PAGE = "/today";

/**
 * What the entry screen renders on itself, and nothing else does
 * (`features/today/day-entry.tsx`).
 *
 * The day's address answers anybody signed in: the manager with the screen that
 * records, a partner with the day to read — figures, and none of the entry
 * screen's ways of noticing that its day is over. A page cannot set a response
 * header, so the server says which of the two it rendered in the document.
 */
const ENTRY_MARK = 'data-mtm-keep-offline="day-entry"';

/**
 * The messages a page of this application may send, and the one reply.
 *
 * Spelled once more in `src/lib/offline/kept-pages.ts` (`WORKER_MESSAGES`),
 * where the pages send them from — this script cannot import it — and
 * `src/lib/service-worker.test.ts` holds the two spellings to each other.
 */
const MESSAGES = Object.freeze({
  forgetPages: "forget-pages",
  keepDays: "keep-days",
  askKeptPages: "kept-pages?",
  keptPages: "kept-pages",
});

/** Paths a start with no network may land on, sent to the day's page. */
const START_PATHS = new Set(["/"]);

/**
 * Most catch-up days kept, the most recent first.
 *
 * Each is a whole page of HTML fetched in the background on the connection
 * this application exists to cope with; a week of missed days is what a
 * manager catches up on from the yard, and older ones can wait for a desk.
 */
const MAX_KEPT_DAYS = 7;

/** How long a kept catch-up page is trusted before the day's screen refreshes it. */
const KEPT_DAY_MAX_AGE_MS = 30 * 60 * 1000;

/** The header a kept page carries saying when it was kept. */
const KEPT_AT_HEADER = "x-mtm-kept-at";

/** The cache key of a catch-up day's page. */
function dayPageKey(day) {
  return `${DAY_PAGE}?day=${day}`;
}

/** `YYYY-MM-DD` from `?day=`, when the URL is exactly a catch-up day's page. */
function keptDayOf(url) {
  if (url.pathname !== DAY_PAGE) return null;
  const params = [...url.searchParams.keys()];
  const day = url.searchParams.get("day");
  return params.length === 1 && day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/**
 * Most entries the runtime cache may hold.
 *
 * Every deployment renames the build's chunks, and nothing ever removed the
 * ones belonging to the deployment before — a phone that had run this
 * application for a year held a year of dead JavaScript. The Cache API keeps
 * insertion order, so trimming from the front drops what was fetched longest
 * ago, which for content-hashed files is what is no longer referenced.
 */
const RUNTIME_CACHE_MAX_ENTRIES = 120;

/**
 * Paths whose contents can never change under a given URL.
 *
 * Next names every build asset after a hash of its contents, so a revalidation
 * can only ever return what is already held. Asking anyway used to re-download
 * the whole bundle in the background on every page view — on the connection
 * this application exists to cope with.
 */
function isImmutable(pathname) {
  return pathname.startsWith("/_next/static/") || pathname.startsWith("/icons/");
}

/** A request for a page's server components rather than for a file. */
function isPageData(request, url) {
  if (url.searchParams.has("_rsc")) return true;
  const headers = request.headers;
  return Boolean(headers && typeof headers.get === "function" && headers.get("RSC") === "1");
}

self.addEventListener("install", (event) => {
  event.waitUntil(keepShell());
  // A new worker takes over at once: an old shell paired with a new server is
  // the one combination guaranteed to confuse.
  self.skipWaiting();
});

/**
 * The offline page, and every script and stylesheet its HTML names.
 *
 * The page alone used to be kept, and a start with no network got HTML that
 * could not hydrate: its client parts — the retry button, the sentence that
 * asks whether the day's page is here — live in chunks no other page loads,
 * so nothing had ever fetched them and the runtime cache had nothing to answer
 * with. Hydration loads some of those chunks from the flight payload rather
 * than from a `script` tag, so both spellings are read (`shellAssetsOf`).
 *
 * The page is required — without it there is no shell — and each asset is
 * best effort: one that cannot be fetched must not leave the fleet with no
 * worker at all. What a previous deployment left in this cache is dropped, so
 * it does not grow by one bundle per release.
 */
async function keepShell() {
  const cache = await caches.open(SHELL_CACHE);
  const page = await fetch(OFFLINE_URL);
  if (!page.ok) throw new Error(`the offline page answered ${page.status}`);
  const html = await page.clone().text();
  await cache.put(OFFLINE_URL, page);

  const assets = shellAssetsOf(html);
  await Promise.all(
    assets.map(async (asset) => {
      try {
        const response = await fetch(new URL(asset, self.location.origin).toString());
        if (response.ok) await cache.put(asset, response);
      } catch {
        // Fetched again by the page itself when it is next opened with a network.
      }
    }),
  );

  const wanted = new Set([OFFLINE_URL, ...assets]);
  const keys = await cache.keys();
  await Promise.all(
    keys.map((key) => (wanted.has(new URL(key.url).pathname) ? undefined : cache.delete(key))),
  );
}

/**
 * The build assets a page's HTML names, as absolute paths, each once.
 *
 * `<script src="/_next/static/chunks/….js">` and `<link href="…css">` for what
 * the document loads itself; `"static/chunks/….js"` inside the flight payload
 * for what hydration loads afterwards.
 */
function shellAssetsOf(html) {
  const assets = new Set();
  for (const match of html.matchAll(
    /(?:\/_next\/)?static\/(?:chunks|css|media)\/[^"'\\\s?#<>]+/g,
  )) {
    assets.add(match[0].startsWith("/") ? match[0] : `/_next/${match[0]}`);
  }
  return [...assets];
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== RUNTIME_CACHE && key !== PAGES_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Writes are never intercepted. The application queues them itself, and a
  // service worker replaying a POST would be a second, invisible queue.
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Data endpoints must never be served stale: a balance from an hour ago read
  // as current is worse than an honest error.
  if (url.pathname.startsWith("/api/")) return;

  // Page data is data too. The router asks for a page's server components with
  // an `RSC` header and a `_rsc` parameter that is the same for every request
  // to that page, so a stale-while-revalidate answer to `router.refresh()` is
  // the payload from before the write it was called to show: a repayment
  // accepted, and a balance that has not moved.
  if (isPageData(request, url)) return;

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, request, url));
    return;
  }

  if (isImmutable(url.pathname)) {
    event.respondWith(cacheFirst(event, request));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, request));
});

/**
 * A page: always from the network while there is one.
 *
 * The day's entry page is kept each time it is loaded, so the copy is the
 * latest the manager saw. With no network, that page answers for itself and
 * for the start URL; anything else gets the offline page.
 */
async function navigate(event, request, url) {
  const keptDay = keptDayOf(url);
  try {
    const response = await fetch(request);
    if (isSignedOut(response)) {
      // Whoever holds the phone now has no session: nothing of the previous
      // person's day may open for them with no network.
      event.waitUntil(caches.delete(PAGES_CACHE));
    } else if (url.pathname === DAY_PAGE && url.search === "" && isDayPage(response)) {
      event.waitUntil(keep(DAY_PAGE, response.clone()));
    } else if (keptDay && isDayPage(response)) {
      // Only a day already kept is refreshed: which days are kept is the day's
      // screen's decision (`keepDays`), not every link that was followed.
      const copy = response.clone();
      event.waitUntil(
        caches.open(PAGES_CACHE).then(async (cache) => {
          if (await cache.match(dayPageKey(keptDay))) await keep(dayPageKey(keptDay), copy);
        }),
      );
    }
    return response;
  } catch {
    const pages = await caches.open(PAGES_CACHE);
    if (keptDay) {
      const day = await pages.match(dayPageKey(keptDay));
      if (day) return day;
    }
    const kept = await pages.match(DAY_PAGE);
    if (kept && url.pathname === DAY_PAGE && url.search === "") return kept;
    if (kept && START_PATHS.has(url.pathname)) {
      return Response.redirect(new URL(DAY_PAGE, self.location.origin).toString(), 302);
    }
    const shell = await caches.open(SHELL_CACHE);
    return (await shell.match(OFFLINE_URL)) ?? Response.error();
  }
}

/**
 * Whether a response is the day's page itself.
 *
 * Not a redirect to the sign-in screen for a lapsed session, nor an error page:
 * keeping either would answer the next start with no network with something
 * that cannot record. Whether it is the page that records is in its body, which
 * `keep` reads.
 */
function isDayPage(response) {
  if (!response.ok || response.redirected) return false;
  if (response.url && new URL(response.url).pathname !== DAY_PAGE) return false;
  const type = response.headers.get("content-type");
  return type === null || type.includes("text/html");
}

/** A navigation the server answered by sending the reader to sign in. */
function isSignedOut(response) {
  if (response.status === 401) return true;
  return Boolean(
    response.redirected && response.url && new URL(response.url).pathname === "/sign-in",
  );
}

/**
 * Keeps a day's page under `key`, carrying the moment it was kept — if it is the
 * entry screen.
 *
 * A page without the mark is a reader's, or one whose entry screen failed to
 * render, and is left out. Whatever was kept before stays: after a failed
 * render, that is the last page that could record.
 */
async function keep(key, response) {
  const body = await response.text();
  if (!body.includes(ENTRY_MARK)) return;

  const headers = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });
  headers[KEPT_AT_HEADER] = String(Date.now());
  const cache = await caches.open(PAGES_CACHE);
  await cache.put(
    key,
    new Response(body, { status: response.status, statusText: response.statusText, headers }),
  );
}

/**
 * Keeps the entry pages of the catch-up days the day's screen lists, and forgets
 * the rest. A page kept recently is not fetched again; one no longer listed —
 * the day has since been recorded — is dropped.
 */
async function keepDays(days) {
  const wanted = [...new Set(days.filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)))]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MAX_KEPT_DAYS);
  const cache = await caches.open(PAGES_CACHE);

  const keys = await cache.keys();
  await Promise.all(
    keys.map((key) => {
      const day = keptDayOf(new URL(key.url));
      return day && !wanted.includes(day) ? cache.delete(key) : undefined;
    }),
  );

  for (const day of wanted) {
    const held = await cache.match(dayPageKey(day));
    const keptAt = held ? Number(held.headers.get(KEPT_AT_HEADER)) : 0;
    if (held && Date.now() - keptAt < KEPT_DAY_MAX_AGE_MS) continue;
    try {
      const response = await fetch(new URL(dayPageKey(day), self.location.origin).toString(), {
        credentials: "same-origin",
      });
      if (isSignedOut(response)) {
        await caches.delete(PAGES_CACHE);
        return;
      }
      if (isDayPage(response)) await keep(dayPageKey(day), response);
    } catch {
      // No network after all; the next visit to the day's screen tries again.
      return;
    }
  }
}

self.addEventListener("message", (event) => {
  // Refused unless a page of this application sent it. Both messages below
  // reach into the pages cache — one empties it, the other decides what it may
  // hold — and a worker that acts on whatever arrives cannot tell the sign-in
  // screen from a document on another origin that has found its way to this
  // client. `origin` is the sender's origin and `source` the client it was
  // sent from; a message carrying neither is not one of ours either.
  if (event.origin !== self.location.origin || !event.source) return;

  const data = event.data;
  if (!data || typeof data.type !== "string") return;
  // Sent by the sign-in screen, and by a page whose session the server has
  // turned away: a copy of one person's day must not open for whoever holds
  // the phone next.
  if (data.type === MESSAGES.forgetPages) {
    event.waitUntil(caches.delete(PAGES_CACHE));
  }
  // Sent by the day's screen with the catch-up days it lists.
  if (data.type === MESSAGES.keepDays && Array.isArray(data.days)) {
    event.waitUntil(keepDays(data.days.filter((day) => typeof day === "string")));
  }
  // Asked by the offline page, which must not promise that the day's entry
  // screen will open unless a copy of it is actually here. Answered on the
  // port the page sent, so the answer reaches the asker and nobody else.
  if (data.type === MESSAGES.askKeptPages && event.ports && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(
      caches
        .open(PAGES_CACHE)
        .then((cache) => cache.match(DAY_PAGE))
        .then((kept) => port.postMessage({ type: MESSAGES.keptPages, dayKept: Boolean(kept) })),
    );
  }
});

/**
 * A hashed asset: held once, then never asked for again. The offline page's
 * own assets live in the shell rather than here, where a year of other pages
 * would trim them away.
 */
async function cacheFirst(event, request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached =
    (await cache.match(request)) ?? (await (await caches.open(SHELL_CACHE)).match(request));
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    // `waitUntil`, because a worker may be stopped the moment it has answered,
    // and a put that never finished is an asset fetched again next time.
    event.waitUntil(store(cache, request, response.clone()));
  }
  return response;
}

/** Everything else: answer from the cache, and catch up in the background. */
async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);

  const network = fetch(request)
    .then(async (response) => {
      if (response.ok) await store(cache, request, response.clone());
      return response;
    })
    // Nothing kept and no network: a network error, which is what the page's
    // fetch would have met without this worker. Handing `respondWith` the
    // missing cache entry itself (`undefined`) is refused by the browser, which
    // reports the worker as broken rather than the request as failed.
    .catch(() => cached ?? Response.error());

  if (!cached) return network;
  event.waitUntil(network);
  return cached;
}

async function store(cache, request, response) {
  await cache.put(request, response);
  await trim(cache);
}

async function trim(cache) {
  const keys = await cache.keys();
  const excess = keys.length - RUNTIME_CACHE_MAX_ENTRIES;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  const url = sameOriginPath(payload.url);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: NOTIFICATION_ICON,
      badge: NOTIFICATION_BADGE,
      // One notification per destination: tonight's reminder replaces
      // yesterday's unread one rather than piling up beside it, and says so
      // with a sound only when it is news.
      tag: typeof payload.tag === "string" ? payload.tag : `mtm:${url}`,
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification.data && event.notification.data.url;
  const target = sameOriginPath(raw);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      // Reuse an open tab rather than stacking another one.
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

/** Only paths on this origin. A push payload is not a place to send the user elsewhere. */
function sameOriginPath(url) {
  if (typeof url !== "string") return "/";
  if (!url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return "/";
  return url;
}

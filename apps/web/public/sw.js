/*
 * Service worker of the installed app (H1). While the server cannot be reached, opening or
 * reloading the app shows a page that says so, instead of the browser's own error. With
 * "Offline-Nutzung" on (H2) the page has put the files of the app into a cache of its own, and
 * the app opens from there; its data lies with the page, not here. It also shows the push messages
 * of Hakerl (D5): what to show comes with the message; nothing is asked of the server here.
 *
 * Plain script on purpose (no build step): the production CSP is script-src 'self'.
 */
// The number goes up with every change to the offline page, so that the old copy goes.
const CACHE = "hakerl-offline-v3";
const OFFLINE = ["/offline.html", "/offline.css", "/icons/icon-192.png", "/favicon.svg"];
// The files of the app (H2, src/offline/app-files.ts). Only there while it is switched on.
const APP = "hakerl-app";
// A weak signal is no signal: with the app at hand, the server gets this long.
const PATIENCE_MS = 6000;
// What another app shared (H3), until the page took it over: kept by "activate".
const SHARE = "hakerl-share";
const SHARE_LIMITS = { title: 1000, text: 20000, url: 2000 };
const SHARE_KEEP = 20;
const SHARE_DAY_MS = 24 * 60 * 60 * 1000;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(OFFLINE)));
  // A new version takes over at once: it only answers page loads.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name !== CACHE && name !== SHARE && name !== APP)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/**
 * A share from another app (H3): the system posts title, text and address to /share. They are
 * kept here under a random id, never in an address, the history of the browser or a log, and
 * the page /share?id=… makes a proposal of them that the user has to confirm.
 */
async function keepShare(request) {
  const form = await request.formData();
  const field = (name) => {
    const value = form.get(name);
    return typeof value === "string" ? value.slice(0, SHARE_LIMITS[name]) : "";
  };
  const id = crypto.randomUUID();
  const cache = await caches.open(SHARE);
  // Old and too many entries go first: older than a day, then the oldest beyond 20.
  const entries = [];
  for (const key of await cache.keys()) {
    const kept = await cache.match(key);
    const at = kept ? Number((await kept.clone().json()).at) : 0;
    if (!kept || !(Date.now() - at < SHARE_DAY_MS)) await cache.delete(key);
    else entries.push({ key, at });
  }
  entries.sort((a, b) => a.at - b.at);
  for (const entry of entries.slice(0, Math.max(0, entries.length - (SHARE_KEEP - 1)))) {
    await cache.delete(entry.key);
  }
  const body = JSON.stringify({
    title: field("title"),
    text: field("text"),
    url: field("url"),
    at: Date.now(),
  });
  await cache.put(
    new Request(`/share-entry/${id}`),
    new Response(body, { headers: { "Content-Type": "application/json" } }),
  );
  return Response.redirect(`/share?id=${id}`, 303);
}

/** A file of the app, if this device keeps it. Asking does not make the cache. */
async function kept(path) {
  return caches.match(path, { cacheName: APP, ignoreVary: true });
}

/**
 * A page load: always the network first. Without an answer the kept app opens and shows what
 * the device knows; without it, the page that says there is no connection.
 */
async function openPage(request, url) {
  // Files to download are no page of the app.
  const app = /^\/(api|erweiterung)\//.test(url.pathname) ? undefined : await kept("/index.html");
  try {
    const answer = fetch(request);
    if (!app) return await answer;
    // A page load takes no signal: the server's answer is no longer waited for.
    const late = new Promise((_, reject) => setTimeout(reject, PATIENCE_MS));
    return await Promise.race([answer, late]);
  } catch {
    return app ?? (await caches.match("/offline.html")) ?? Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Before the branch for page loads: a share is a POST that loads a page.
  if (request.method === "POST" && url.pathname === "/share") {
    event.respondWith(keepShare(request));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(openPage(request, url));
    return;
  }
  if (request.method === "GET" && url.pathname.startsWith("/assets/")) {
    // These never change under their name: the kept file is as good as the server's.
    event.respondWith(kept(url.pathname).then((hit) => hit ?? fetch(request)));
    return;
  }
  if (
    request.method === "GET" &&
    ["/theme-boot.js", "/manifest.webmanifest", "/manifest.en.webmanifest"].includes(url.pathname)
  ) {
    event.respondWith(
      fetch(request).catch(() => kept(url.pathname).then((hit) => hit ?? Response.error())),
    );
    return;
  }
  // What the offline page itself needs comes from the cache when the network fails.
  if (request.method === "GET" && OFFLINE.includes(url.pathname)) {
    event.respondWith(
      fetch(request).catch(() => caches.match(request).then((hit) => hit ?? Response.error())),
    );
  }
});

/**
 * A path in Hakerl, never another site. The value is resolved first, as the browser will
 * resolve it ("/\\example.org" and "/\t/example.org" lead away too): what lands elsewhere leads
 * home.
 */
function pathOf(value) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}

/** What came with a push message: an object, or an empty one for anything else. */
function dataOf(event) {
  try {
    const data = event.data ? event.data.json() : null;
    return typeof data === "object" && data !== null ? data : {};
  } catch {
    return {};
  }
}

self.addEventListener("push", (event) => {
  const data = dataOf(event);
  const title = typeof data.title === "string" && data.title ? data.title : "Hakerl";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: "/icons/icon-192.png",
    data: { url: pathOf(data.url) },
  };
  // Messages about the same task replace each other.
  if (typeof data.tag === "string" && data.tag) options.tag = data.tag;
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    pathOf(event.notification.data && event.notification.data.url),
    self.location.origin,
  ).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      // A window of Hakerl that is open goes there; else a new one opens.
      if (!open) return self.clients.openWindow(target);
      return open
        .focus()
        .then((client) => client.navigate(target))
        .catch(() => self.clients.openWindow(target));
    }),
  );
});

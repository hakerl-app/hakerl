import { APP_CACHE } from "./settings";

// The files of the app itself (H2), so that it opens without a connection. Which ones there are
// says /app-files.json, written by the build (vite.config.ts); public/sw.js hands them out.

/** Keeps the files of the version the server has now; those of an older one go. */
export async function keepAppFiles(): Promise<void> {
  const list = await fetch("/app-files.json", { cache: "no-store" });
  if (!list.ok) throw new Error("The list of files is missing");
  const files = (await list.json()) as string[];
  const page = await fetch("/", { cache: "no-store" });
  const html = await page.clone().text();
  // An update in this very moment: page and list belong to two versions. The next start tries
  // again; until then the files of before stay.
  const named = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  if (!page.ok || named.length === 0 || !named.every((file) => file && files.includes(file))) {
    throw new Error("Page and files belong to different versions");
  }
  const cache = await caches.open(APP_CACHE);
  await Promise.all(
    files.map(async (file) => {
      // Files with a hash in their name never change.
      if (file.startsWith("/assets/") && (await cache.match(file))) return;
      const answer = await fetch(file, { cache: "no-cache" });
      if (!answer.ok) throw new Error(`${file} is missing`);
      await cache.put(file, answer);
    }),
  );
  // Last, so that the kept page never names a file that is not there.
  await cache.put("/index.html", page);
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/index.html" && !files.includes(pathname)) await cache.delete(request);
  }
}

export async function dropAppFiles(): Promise<void> {
  if ("caches" in window) await caches.delete(APP_CACHE);
}

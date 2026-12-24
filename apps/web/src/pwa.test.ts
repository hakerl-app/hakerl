import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// H1: the app can be installed. What browsers need for that lies in public/ and index.html.

const root = join(import.meta.dirname, "..");
const publicFile = (path: string) => join(root, "public", path);
const tokens = JSON.parse(
  readFileSync(join(root, "..", "..", "design", "tokens.json"), "utf8"),
) as { neutral: { hell: { bg: string }; dunkel: { bg: string } } };

interface Icon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}
interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  lang: string;
  background_color: string;
  theme_color: string;
  icons: Icon[];
  shortcuts: { name: string; url: string }[];
  share_target?: {
    action: string;
    method: string;
    enctype: string;
    params: Record<string, string>;
  };
}
const manifest = JSON.parse(readFileSync(publicFile("manifest.webmanifest"), "utf8")) as Manifest;

/** Width and height of a PNG file, from its header. */
function pngSize(path: string): { width: number; height: number } {
  const data = readFileSync(path);
  expect(data.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

describe("the web app manifest (H1)", () => {
  it("names the app and opens it standing alone, from the start page", () => {
    expect(manifest.name).toBe("Hakerl");
    expect(manifest.short_name).toBe("Hakerl");
    expect(manifest.start_url).toBe("/");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.lang).toBe("de");
  });

  it("takes its colours from the design tokens", () => {
    expect(manifest.background_color).toBe(tokens.neutral.hell.bg);
    expect(manifest.theme_color).toBe(tokens.neutral.hell.bg);
  });

  it("has icons of 192 and 512 pixels and a maskable one, each with the size it states", () => {
    const of = (purpose: string, sizes: string) =>
      manifest.icons.find((icon) => icon.purpose === purpose && icon.sizes === sizes);
    expect(of("any", "192x192")).toBeDefined();
    expect(of("any", "512x512")).toBeDefined();
    expect(of("maskable", "512x512")).toBeDefined();
    for (const icon of manifest.icons) {
      expect(icon.type).toBe("image/png");
      const [width = "", height = ""] = icon.sizes.split("x");
      expect(pngSize(publicFile(icon.src))).toEqual({
        width: Number(width),
        height: Number(height),
      });
    }
  });

  it("offers shortcuts to pages that exist", () => {
    expect(manifest.shortcuts.map((entry) => entry.url)).toEqual(["/my-day", "/inbox", "/planned"]);
  });
});

describe("the English manifest (J8)", () => {
  const english = JSON.parse(
    readFileSync(publicFile("manifest.en.webmanifest"), "utf8"),
  ) as Manifest & { description: string };

  it("differs from the German one only in its words", () => {
    const words = (entry: Manifest) => ({
      ...entry,
      lang: "",
      description: "",
      shortcuts: entry.shortcuts.map((shortcut) => ({ ...shortcut, name: "", short_name: "" })),
    });
    expect(english.lang).toBe("en-GB");
    expect(english.shortcuts.map((entry) => entry.name)).toEqual(["My Day", "My tasks", "Planned"]);
    expect(words(english)).toEqual(words(manifest));
  });
});

describe("index.html (H1)", () => {
  const html = readFileSync(join(root, "index.html"), "utf8");

  it("links the manifest and the icon for iOS", () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(pngSize(publicFile("icons/apple-touch-icon.png"))).toEqual({ width: 180, height: 180 });
  });

  it("uses the whole display, and leaves the strip around the clock to iOS (V74)", () => {
    for (const page of [html, readFileSync(publicFile("offline.html"), "utf8")]) {
      expect(page).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover" \/>/);
      expect(page).not.toContain("apple-mobile-web-app-status-bar-style");
    }
  });

  it("colours the system bars like the page, which the header stands on, light and dark", () => {
    expect(html).toContain(
      `<meta name="theme-color" content="${tokens.neutral.hell.bg}" media="(prefers-color-scheme: light)" />`,
    );
    expect(html).toContain(
      `<meta name="theme-color" content="${tokens.neutral.dunkel.bg}" media="(prefers-color-scheme: dark)" />`,
    );
  });
});

describe("the service worker (H1)", () => {
  const worker = readFileSync(publicFile("sw.js"), "utf8");

  it("keeps exactly the files of the offline page, and they exist", () => {
    const list = /const OFFLINE = (\[[^\]]*\]);/.exec(worker)?.[1] ?? "[]";
    const files = JSON.parse(list) as string[];
    expect(files).toContain("/offline.html");
    for (const file of files) expect(existsSync(publicFile(file))).toBe(true);
    // Everything the offline page loads is on the list.
    const page = readFileSync(publicFile("offline.html"), "utf8");
    for (const [, address = ""] of page.matchAll(/(?:href|src)="(\/[^"]+)"/g)) {
      if (address !== "/") expect(files).toContain(address);
    }
  });

  /**
   * Asks the worker for an address, with these files of the app kept (H2, null: switched off)
   * and a network that answers, fails or never answers.
   */
  async function ask(
    path: string,
    files: Record<string, string> | null,
    network: "answers" | "fails" | "silent",
    mode = "navigate",
  ) {
    let handler: ((event: unknown) => void) | undefined;
    const looked: string[] = [];
    const written: string[] = [];
    runInNewContext(worker, {
      self: {
        location: { origin: "https://hakerl.example.at" },
        addEventListener: (type: string, next: (event: unknown) => void) => {
          if (type === "fetch") handler = next;
        },
      },
      caches: {
        match: (key: string | { url: string }, from?: { cacheName: string }) => {
          const file = typeof key === "string" ? key : new URL(key.url).pathname;
          looked.push(file);
          if (from?.cacheName === "hakerl-app") return Promise.resolve(files?.[file]);
          return Promise.resolve(file === "/offline.html" ? "offline page" : undefined);
        },
        open: (name: string) => {
          written.push(name);
          return Promise.reject(new Error("the worker writes nothing here"));
        },
      },
      fetch: () =>
        network === "answers"
          ? Promise.resolve("server")
          : network === "fails"
            ? Promise.reject(new TypeError("Failed to fetch"))
            : new Promise(() => undefined),
      setTimeout: (work: () => void) => setTimeout(work, 0),
      Response: { error: () => "error" },
      URL,
      Promise,
    });
    let answer: Promise<unknown> | undefined;
    handler?.({
      request: { url: `https://hakerl.example.at${path}`, method: "GET", mode },
      respondWith: (response: Promise<unknown>) => {
        answer = response;
      },
    });
    expect(written).toEqual([]);
    return { answer: await answer, looked, handled: answer !== undefined };
  }
  const APP = { "/index.html": "app", "/assets/a.js": "kept file" };

  it("asks the server first and opens the kept app only without an answer (H2)", async () => {
    expect((await ask("/my-day", APP, "answers")).answer).toBe("server");
    expect((await ask("/my-day", APP, "fails")).answer).toBe("app");
    // A signal too weak to load anything is no signal.
    expect((await ask("/my-day", APP, "silent")).answer).toBe("app");
    expect((await ask("/assets/a.js", APP, "fails", "cors")).answer).toBe("kept file");
  });

  it("shows the page without a connection while working offline is switched off", async () => {
    expect((await ask("/my-day", null, "fails")).answer).toBe("offline page");
    // A file to download never opens the app in its place.
    expect((await ask("/api/attachments/1", APP, "fails")).answer).toBe("offline page");
  });

  it("never touches the data of the app", async () => {
    const asked = await ask("/api/my-day", APP, "answers", "cors");
    expect(asked.handled).toBe(false);
    expect(asked.looked).toEqual([]);
  });

  /** Runs sw.js against a stand-in of the worker's world and returns its handlers. */
  function load() {
    const handlers = new Map<string, (event: unknown) => void>();
    const shown: { title: string; options: Record<string, unknown> }[] = [];
    const opened: string[] = [];
    const windows: {
      url: string;
      focus: () => Promise<unknown>;
      navigate: (url: string) => Promise<unknown>;
    }[] = [];
    const self = {
      location: { origin: "https://hakerl.example.at" },
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        handlers.set(type, handler);
      },
      skipWaiting: () => undefined,
      registration: {
        showNotification: (title: string, options: Record<string, unknown>) => {
          shown.push({ title, options });
          return Promise.resolve();
        },
      },
      clients: {
        matchAll: () => Promise.resolve(windows),
        openWindow: (url: string) => {
          opened.push(url);
          return Promise.resolve(null);
        },
        claim: () => Promise.resolve(),
      },
    };
    runInNewContext(worker, { self, caches: {}, URL, Promise });
    return { handlers, shown, opened, windows };
  }

  /** Fires an event and waits for what it hands to waitUntil. */
  async function fire(handler: ((event: unknown) => void) | undefined, event: object) {
    let waiting: Promise<unknown> = Promise.resolve();
    handler?.({
      ...event,
      waitUntil: (promise: Promise<unknown>) => {
        waiting = promise;
      },
    });
    await waiting;
  }

  it("shows a push message with its text, icon and tag, and the path to open (D5)", async () => {
    const { handlers, shown } = load();
    await fire(handlers.get("push"), {
      data: {
        json: () => ({
          title: "Hakerl",
          body: "Max hat dich in „Router tauschen“ erwähnt",
          url: "/tasks/1?notification=2",
          tag: "1",
        }),
      },
    });
    expect(shown).toEqual([
      {
        title: "Hakerl",
        options: {
          body: "Max hat dich in „Router tauschen“ erwähnt",
          icon: "/icons/icon-192.png",
          data: { url: "/tasks/1?notification=2" },
          tag: "1",
        },
      },
    ]);
    // A message that is no JSON, or leads elsewhere, still shows; a click leads home.
    await fire(handlers.get("push"), { data: { json: () => JSON.parse("kein json") as unknown } });
    await fire(handlers.get("push"), { data: { json: () => ({ url: "//boese.example/x" }) } });
    // Read as the browser reads them, these lead away as well.
    for (const url of ["/\\boese.example/x", "/\t/boese.example/x", "/\\/boese.example"]) {
      await fire(handlers.get("push"), { data: { json: () => ({ url }) } });
    }
    expect(shown.slice(1).map((entry) => entry.options["data"])).toEqual([
      { url: "/" },
      { url: "/" },
      { url: "/" },
      { url: "/" },
      { url: "/" },
    ]);
  });

  it("opens the task of a message in a window of Hakerl, or in a new one (D5)", async () => {
    const { handlers, opened, windows } = load();
    const closed: string[] = [];
    const click = (url: unknown) => ({
      notification: { data: { url }, close: () => closed.push("x") },
    });
    await fire(handlers.get("notificationclick"), click("/tasks/1?notification=2"));
    expect(opened).toEqual(["https://hakerl.example.at/tasks/1?notification=2"]);
    expect(closed).toHaveLength(1);

    const navigated: string[] = [];
    const own = {
      url: "https://hakerl.example.at/my-day",
      focus: () => Promise.resolve(own),
      navigate: (url: string) => {
        navigated.push(url);
        return Promise.resolve(own);
      },
    };
    windows.push(own);
    await fire(handlers.get("notificationclick"), click("https://boese.example/x"));
    expect(navigated).toEqual(["https://hakerl.example.at/"]);
    expect(opened).toHaveLength(1);
  });
});

describe("sharing into the installed app (H3)", () => {
  const worker = readFileSync(publicFile("sw.js"), "utf8");

  it("is a target for text and addresses, posted as a form, no files", () => {
    expect(manifest.share_target).toEqual({
      action: "/share",
      method: "POST",
      enctype: "application/x-www-form-urlencoded",
      params: { title: "title", text: "text", url: "url" },
    });
  });

  /** Runs sw.js with a cache in memory and returns its fetch handler and the share cache. */
  function load() {
    const handlers = new Map<string, (event: unknown) => void>();
    const stores = new Map<string, Map<string, Response>>();
    const cacheOf = (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        keys: () => Promise.resolve([...store.keys()].map((key) => new Request(key))),
        match: (request: Request) => Promise.resolve(store.get(new URL(request.url).href)?.clone()),
        put: (request: Request, response: Response) => {
          store.set(new URL(request.url).href, response);
          return Promise.resolve();
        },
        delete: (request: Request) => Promise.resolve(store.delete(new URL(request.url).href)),
      };
    };
    const origin = "https://hakerl.example";
    class ScopedRequest extends Request {
      constructor(input: string, init?: RequestInit) {
        super(new URL(input, origin), init);
      }
    }
    const self = {
      location: { origin },
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        handlers.set(type, handler);
      },
      skipWaiting: () => undefined,
      clients: { claim: () => Promise.resolve() },
    };
    const responses = {
      redirect: (url: string, status: number) =>
        new Response(null, { status, headers: { Location: url } }),
    };
    class WorkerResponse extends Response {
      static override redirect(url: string, status: number) {
        return responses.redirect(url, status);
      }
    }
    runInNewContext(worker, {
      self,
      caches: { open: (name: string) => Promise.resolve(cacheOf(name)) },
      URL,
      Promise,
      Request: ScopedRequest,
      Response: WorkerResponse,
      crypto,
      Date,
      Number,
      JSON,
      Math,
    });
    const share = async (fields: Record<string, string>) => {
      const body = new URLSearchParams(fields);
      let answer: Promise<Response> | undefined;
      handlers.get("fetch")?.({
        request: new Request(`${origin}/share`, {
          method: "POST",
          body,
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        }),
        respondWith: (response: Promise<Response>) => {
          answer = response;
        },
      });
      if (!answer) throw new Error("not answered");
      return answer;
    };
    return { share, stores, origin };
  }

  it("keeps what was shared under a random id and leads to /share?id=…", async () => {
    const { share, stores } = load();
    const answer = await share({ title: "Artikel", text: "Lesen", url: "https://example.com/a" });
    expect(answer.status).toBe(303);
    const location = answer.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/share\?id=[0-9a-f-]{36}$/);
    const id = location.slice("/share?id=".length);
    const kept = stores.get("hakerl-share");
    const entry = kept?.get(`https://hakerl.example/share-entry/${id}`);
    expect(await entry?.json()).toMatchObject({
      title: "Artikel",
      text: "Lesen",
      url: "https://example.com/a",
    });
  });

  it("cuts every field to its limit and keeps at most 20 entries, the oldest go first", async () => {
    const { share, stores } = load();
    await share({ title: "t".repeat(2000) });
    const [first] = [...(stores.get("hakerl-share")?.values() ?? [])];
    expect(((await first?.clone().json()) as { title: string }).title).toHaveLength(1000);
    for (let n = 0; n < 25; n += 1) await share({ text: `Eintrag ${String(n)}` });
    const kept = stores.get("hakerl-share");
    expect(kept?.size).toBe(20);
    const texts = await Promise.all(
      [...(kept?.values() ?? [])].map(
        async (response) => ((await response.clone().json()) as { text: string }).text,
      ),
    );
    expect(texts).toContain("Eintrag 24");
    expect(texts).not.toContain("Eintrag 0");
  });
});

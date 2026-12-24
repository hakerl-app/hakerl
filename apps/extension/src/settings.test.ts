import { beforeEach, describe, expect, it } from "vitest";

import {
  clearSettings,
  loadSettings,
  loadTarget,
  originPattern,
  parseAddress,
  saveSettings,
  saveTarget,
} from "./settings.ts";
import { type FakeChrome, installFakeChrome } from "./test/fake-chrome.ts";

// The settings of the extension (F7): the address of Hakerl, the one permission for it, and
// what stays in the local storage of the browser.

describe("the address of Hakerl", () => {
  it.each([
    ["https://hakerl.example.at", "https://hakerl.example.at", false],
    ["  https://hakerl.example.at/  ", "https://hakerl.example.at", false],
    ["https://hakerl.example.at/my-day?x=1", "https://hakerl.example.at", false],
    ["hakerl.example.at", "https://hakerl.example.at", false],
    ["HTTPS://Hakerl.Example.AT:8443", "https://hakerl.example.at:8443", false],
    ["http://hakerl.intern:8080", "http://hakerl.intern:8080", true],
    ["http://localhost:4173", "http://localhost:4173", false],
    ["http://127.0.0.1:3000", "http://127.0.0.1:3000", false],
  ])("takes %s as %s", (typed, origin, insecure) => {
    expect(parseAddress(typed)).toEqual({ ok: true, origin, insecure });
  });

  it.each([
    [""],
    ["   "],
    ["ftp://hakerl.example.at"],
    ["file:///etc/passwd"],
    ["javascript:alert(1)"],
    ["https://anna:geheim@hakerl.example.at"],
    ["https://"],
    ["chrome://extensions"],
  ])("refuses %j", (typed) => {
    expect(parseAddress(typed)).toEqual({ ok: false });
  });

  it("asks for the permission of exactly this origin", () => {
    expect(originPattern("https://hakerl.example.at")).toBe("https://hakerl.example.at/*");
    expect(originPattern("http://hakerl.intern:8080")).toBe("http://hakerl.intern/*");
  });
});

describe("the local storage of the extension", () => {
  let fake: FakeChrome;
  const settings = {
    base: "https://hakerl.example.at",
    token: "hk_geheim",
    name: "Anna Kern",
    email: "anna@example.at",
  };

  beforeEach(() => {
    fake = installFakeChrome();
  });

  it("keeps address, token and owner in storage.local only", async () => {
    expect(await loadSettings()).toBeNull();
    await saveSettings(settings);
    expect(await loadSettings()).toEqual(settings);
    expect(Object.keys(fake.stored)).toEqual(["settings"]);
    // There is no storage.sync in the stand-in: using it would fail here.
    expect((globalThis as { chrome: { storage: object } }).chrome.storage).not.toHaveProperty(
      "sync",
    );
  });

  it("ignores what is not a whole setting", async () => {
    fake.stored["settings"] = { base: "https://hakerl.example.at", token: 5 };
    expect(await loadSettings()).toBeNull();
  });

  it("remembers the last place; the inbox when there is none", async () => {
    expect(await loadTarget()).toBe("inbox");
    await saveTarget({ projectId: "a7c0b1d2-0000-4000-8000-000000000001" });
    expect(await loadTarget()).toEqual({ projectId: "a7c0b1d2-0000-4000-8000-000000000001" });
    await saveTarget("inbox");
    expect(await loadTarget()).toBe("inbox");
  });

  it("forgets token and place on „Trennen“", async () => {
    await saveSettings(settings);
    await saveTarget({ projectId: "p1" });
    await clearSettings();
    expect(fake.stored).toEqual({});
    expect(await loadSettings()).toBeNull();
  });
});

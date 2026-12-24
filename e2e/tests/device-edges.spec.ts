import type { Page } from "@playwright/test";

import { pageOverflow } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// V74: Dynamic Island, round corners and home bar. The sizes are those of an iPhone 16 Pro. An
// app on the home screen begins below the island when held upright; should iOS ever give it the
// whole display, the room at the top has to be right as well.

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
const UPRIGHT = { width: 402, height: 812, insets: { top: 0, right: 0, bottom: 34, left: 0 } };
const WHOLE = { width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 } };
const ACROSS = { width: 874, height: 402, insets: { top: 0, right: 62, bottom: 21, left: 62 } };

async function hold(page: Page, device: typeof UPRIGHT): Promise<Insets> {
  await page.setViewportSize({ width: device.width, height: device.height });
  const session = await page.context().newCDPSession(page);
  await session.send(
    "Emulation.setSafeAreaInsetsOverride" as never,
    {
      insets: device.insets,
    } as never,
  );
  return device.insets;
}

/** What can be pressed below the island, in a round corner or on the home bar. */
async function outOfReach(page: Page, insets: Insets): Promise<string[]> {
  await page.waitForTimeout(400);
  return page.evaluate((room) => {
    const { innerWidth: width, innerHeight: height } = window;
    const found = new Set<string>();
    const look = (x: number, y: number, edge: string) => {
      const control = document
        .elementFromPoint(x, y)
        ?.closest("a[href], button, input, textarea, [role=button], [role=option]");
      if (control) {
        const name = control.getAttribute("aria-label") ?? control.textContent;
        found.add(`${edge}: ${name.trim().slice(0, 40)}`);
      }
    };
    for (let y = 2; y < height; y += 6) {
      for (let x = 2; x < room.left; x += 6) look(x, y, "left");
      for (let x = width - 2; x > width - room.right; x -= 6) look(x, y, "right");
    }
    for (let x = 2; x < width; x += 6) {
      for (let y = 2; y < room.top; y += 6) look(x, y, "top");
    }
    // The home bar itself is 5px high and 8px above the edge; the rest is room around it. What
    // scrolls passes below it, so at its end the last entry has to stand clear.
    const scrolled = [...document.querySelectorAll("*")]
      .filter((element) => element.scrollHeight > element.clientHeight)
      .map((element) => ({ element, before: element.scrollTop }));
    for (const { element } of scrolled) element.scrollTop = element.scrollHeight;
    for (let x = 2; x < width; x += 6) {
      for (let y = height - 2; y > height - 21; y -= 6) look(x, y, "bottom");
    }
    for (const { element, before } of scrolled) element.scrollTop = before;
    return [...found];
  }, insets);
}

for (const [name, device] of Object.entries({ UPRIGHT, WHOLE, ACROSS })) {
  test(`nothing to press lies below the island or on the home bar, ${name} (V74)`, async ({
    page,
    account,
    browserName,
  }, info) => {
    test.skip(browserName !== "chromium", "Only Chromium can play the edges of another display");
    test.skip(info.project.name === "desktop", "A phone");
    test.setTimeout(60_000);
    const insets = await hold(page, device);
    const phone = device.width < 768;
    const free = async () => {
      expect(await outOfReach(page, insets)).toEqual([]);
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    };
    // So many projects that the menu scrolls.
    for (let index = 0; index < 12; index += 1) {
      const made = await account.api.post("/api/projects", {
        data: { name: `Rand ${name} ${String(index)}`, visibility: "PRIVATE" },
      });
      expect(made.ok()).toBe(true);
    }
    await page.goto("/inbox");
    const line = page.getByRole("textbox", { name: "Neue Aufgabe" });
    const title = `Router tauschen ${name}`;
    await line.fill(title);
    await line.press("Enter");
    await expect(page.getByRole("link", { name: title })).toBeVisible();
    await free();

    // The task, the menus and windows that lie over the page.
    await page.getByRole("link", { name: title }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await free();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    if (phone) {
      await page.getByRole("button", { name: "Menü öffnen" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await free();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("combobox").first()).toBeVisible();
    await free();
    await page.keyboard.press("Escape");

    await page.goto("/my-day");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await free();
    await page.goto("/settings/appearance");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await free();
  });
}

test("iOS finds the colour for the strip on every page: nothing lies over it (V77)", async ({
  page,
}, info) => {
  test.skip(info.project.name === "desktop", "A phone");
  /** What Safari hits at the middle of the upper edge; it looks past "pointer-events: none". */
  const hit = () =>
    page.evaluate(() => {
      const edge = document.querySelector<HTMLElement>("[data-page-edge]");
      if (!edge) return "missing";
      edge.style.pointerEvents = "auto";
      const top = document.elementFromPoint(innerWidth / 2, 4);
      edge.style.pointerEvents = "";
      return top === edge ? "edge" : (top?.outerHTML.slice(0, 120) ?? "nothing");
    });
  for (const path of ["/my-day", "/inbox", "/projects", "/planned", "/settings/appearance"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await hit(), path).toBe("edge");
    // Also with the page rolled to its end.
    await page.locator("[data-page-scroll]").evaluate((area) => {
      area.scrollTop = area.scrollHeight;
    });
    expect(await hit(), path).toBe("edge");
  }
  // The title and the buttons of the header begin below it.
  await page.goto("/my-day");
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  const edge = await page.locator("[data-page-edge]").boundingBox();
  expect(title?.y ?? 0).toBeGreaterThanOrEqual((edge?.y ?? 0) + (edge?.height ?? 99));
});

test("the strip around the island has the colour of the page, also in the mode of the app (V74)", async ({
  page,
}, info) => {
  test.skip(info.project.name === "desktop", "A phone");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/my-day");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const look = () =>
    page.evaluate(() => {
      const edge = document.querySelector("[data-page-edge]");
      if (!edge) throw new Error("The edge is missing");
      const box = edge.getBoundingClientRect();
      return {
        width: box.width - document.documentElement.clientWidth,
        high: box.height > 10,
        position: getComputedStyle(edge).position,
        bars: [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) =>
          meta.getAttribute("content"),
        ),
      };
    });
  /** The colour that is really painted in the corner of the page. */
  const painted = async () => {
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 4, height: 4 } });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      context?.drawImage(image, 0, 0);
      const [r = 0, g = 0, b = 0] = context?.getImageData(1, 1, 1, 1).data ?? [];
      return `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    }, png.toString("base64"));
  };
  const light = await painted();
  expect(await look()).toEqual({ width: 0, high: true, position: "fixed", bars: [light, light] });

  // The device turns dark, and the app with it.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(async () => (await look()).bars[0]).not.toBe(light);
  const dark = await painted();
  expect((await look()).bars).toEqual([dark, dark]);

  // Dark in the app on a light device: no light strip above a dark page.
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(async () => (await look()).bars[0]).toBe(light);
  await page.goto("/settings/appearance");
  await page.getByText("Dunkel", { exact: true }).click();
  await expect.poll(async () => (await look()).bars).toEqual([dark, dark]);
});

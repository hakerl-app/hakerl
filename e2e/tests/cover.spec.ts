import { deflateSync } from "node:zlib";

import type { Page } from "@playwright/test";

import {
  atRest,
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { pickUp } from "../support/drag.js";
import { CSRF, expect, test } from "../support/fixtures.js";
import { showColumn } from "../support/project-menu.js";
import { checkInventory, collect, type Inventory } from "../support/style-inventory.js";

// The cover of a card (C15, plan step 9): a PNG among the attachments is
// chosen as the cover. The browser makes the small copy (at most 256 kB and 640 px), the card
// shows it and can still be dragged, and the cover is taken off again. Desktop and phone,
// light and dark.

/** A real PNG of one colour with a stripe, big enough that the browser has to make it small. */
function photo(width: number, height: number): Buffer {
  const crc = (bytes: Buffer) => {
    let c = ~0;
    for (const byte of bytes) {
      c ^= byte;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const stripe = x < width / 3;
      rows.set(stripe ? [27, 77, 166] : [221, 241, 228], at);
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function settle(page: Page): Promise<void> {
  await expect(page.getByRole("status").filter({ hasText: "Lädt" })).toHaveCount(0);
  await page.mouse.move(0, 0);
  await atRest(page);
}

for (const scheme of ["light", "dark"] as const) {
  test(`a picture becomes the cover of its card and the card is still dragged (C15, ${scheme})`, async ({
    page,
    account,
  }, testInfo) => {
    test.setTimeout(120_000);
    const phone = testInfo.project.name === "phone";
    const measure = !phone && scheme === "light";
    await page.emulateMedia({ colorScheme: scheme });
    const all: Inventory[] = [];
    const check = async (where: string) => {
      await settle(page);
      await expectNoAccessibilityViolations(page);
      expect(await tooSmallTargets(page), where).toEqual([]);
      expect(await pageOverflow(page), where).toBeLessThanOrEqual(0);
      if (measure) all.push(await collect(page, where));
    };

    const name = `Titelbild ${testInfo.project.name} ${scheme} ${Date.now()}`;
    const { id: projectId } = (await (
      await account.api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })
    ).json()) as { id: string };
    const { id: taskId } = (await (
      await account.api.post(`/api/projects/${projectId}/tasks`, { data: { title: "Rack" } })
    ).json()) as { id: string };
    const uploaded = await account.api.post(`/api/tasks/${taskId}/attachments?name=Rack.png`, {
      headers: { "Content-Type": "application/octet-stream", ...CSRF },
      data: photo(1800, 1200),
    });
    expect(uploaded.status()).toBe(201);
    const pictureId = ((await uploaded.json()) as { attachments: { id: string }[] }).attachments[0]
      ?.id;

    // The task: „Als Titelbild“ at the picture; pressed, the row says „Titelbild“.
    await page.goto(`/tasks/${taskId}`);
    const button = page.getByRole("button", { name: "Als Titelbild: Rack.png" });
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const row = page.getByRole("listitem").filter({ hasText: "Rack.png" });
    await expect(row.getByText("Titelbild", { exact: true })).toBeVisible();
    await check("Anhang als Titelbild");

    // The small copy: at most 256 kB and 640 px, made by the browser.
    const small = await account.api.get(`/api/attachments/${pictureId}/cover`);
    expect(small.status()).toBe(200);
    expect((await small.body()).length).toBeLessThanOrEqual(256 * 1024);
    const size = await page.evaluate(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, `/api/attachments/${pictureId}/cover`);
    expect(size).toEqual([640, 427]);

    // The board: the card shows the picture across its width, and is still dragged.
    await page.goto(`/projects/${projectId}`);
    const board = page.getByRole("group", { name: "Board" });
    const card = board.getByRole("article", { name: "Rack" });
    const cover = card.locator("img[data-card-cover]");
    await expect(cover).toBeVisible();
    await expect(cover).toHaveAttribute("draggable", "false");
    await expect
      .poll(() => cover.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(640);
    expect((await cover.boundingBox())?.height).toBe(128);
    await check("Karte mit Titelbild");
    await pickUp(page, board.getByRole("button", { name: "Karte verschieben: Rack" }));
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("status").filter({ hasText: "Rack" })).toContainText(
      "Spalte In Arbeit",
    );
    await page.keyboard.press("Space");
    if (phone) await showColumn(page, "In Arbeit");
    await expect(
      board.getByRole("region", { name: "In Arbeit", exact: true }).getByRole("article", {
        name: "Rack",
      }),
    ).toBeAttached();

    // Taken off again: the card has no picture.
    await page.goto(`/tasks/${taskId}`);
    await page.getByRole("button", { name: "Als Titelbild: Rack.png" }).click();
    await expect(page.getByRole("button", { name: "Als Titelbild: Rack.png" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(row.getByText("Titelbild", { exact: true })).toHaveCount(0);
    expect((await account.api.get(`/api/attachments/${pictureId}/cover`)).status()).toBe(404);

    if (measure) {
      // A page with a switched-off button: the inventory checks that it has one look (V1).
      await page.goto("/planned");
      await expect(page.getByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
      await page.getByRole("button", { name: "Neue Aufgabe", exact: true }).first().click();
      await expect(page.getByRole("dialog", { name: "Neue Aufgabe" })).toBeVisible();
      await check("Neue Aufgabe ohne Titel");
      await page.keyboard.press("Escape");
      checkInventory(all);
    }
  });
}

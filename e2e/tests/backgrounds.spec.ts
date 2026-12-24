import { expectNoAccessibilityViolations, pageOverflow } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";

// The picture behind the pages (V72, findings): chosen under "Darstellung", kept in
// the account, never in the way: every text stays readable, light and dark.

const PICTURES = ["waves", "mountains", "leaves", "bubbles", "network", "shapes"];

test("a picture is chosen under Darstellung and stands behind the pages (V72)", async ({
  page,
  setTheme,
}) => {
  await setTheme({});
  await page.goto("/settings/appearance");
  const group = page.getByRole("group", { name: "Hintergrund", exact: true });
  await expect(group.getByRole("radio")).toHaveCount(7);
  await expect(group.getByRole("radio", { name: "Wellen" })).toBeChecked();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/profile") && r.ok());
  await group.getByRole("radio", { name: "Berge" }).check();
  await saved;
  const picture = page.locator("[data-backdrop]");
  await expect(picture).toHaveAttribute("data-backdrop", "mountains");
  await expect(picture.locator("svg")).toHaveAttribute("aria-hidden", "true");

  // Kept in the account: it is there on another page and after loading again.
  await page.goto("/my-day");
  await page.reload();
  await expect(picture).toHaveAttribute("data-backdrop", "mountains");
  // On paper there is no picture.
  await page.emulateMedia({ media: "print" });
  await expect(picture).toBeHidden();
  await page.emulateMedia({ media: null });

  await page.goto("/settings/appearance");
  await group.getByRole("radio", { name: "Ohne Bild" }).check();
  await expect(picture).toHaveCount(0);
});

test("the picture is as soft as chosen under Darstellung, also after loading again (V76)", async ({
  page,
  setTheme,
}) => {
  await setTheme({ background: "shapes" });
  await page.goto("/settings/appearance");
  const picture = page.locator("[data-backdrop]");
  const softness = () =>
    picture
      .locator("svg")
      .evaluate((svg) => Number.parseFloat(getComputedStyle(svg).filter.slice(5)));
  const group = page.getByRole("group", { name: "Unschärfe des Hintergrunds" });
  await expect(group.getByRole("radio", { name: "Leicht" })).toBeChecked();
  const soft = await softness();
  expect(soft).toBeGreaterThan(4);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/profile") && r.ok());
  await group.getByRole("radio", { name: "Stark" }).check();
  await saved;
  await page.reload();
  await expect(group.getByRole("radio", { name: "Stark" })).toBeChecked();
  expect(await softness()).toBeGreaterThan(soft * 2);
  await expectNoAccessibilityViolations(page);
  expect(await pageOverflow(page)).toBe(0);
  await group.getByRole("radio", { name: "Aus" }).check();
  await expect
    .poll(() => picture.locator("svg").evaluate((svg) => getComputedStyle(svg).filter))
    .toBe("none");
  await setTheme({});
});

for (const mode of ["light", "dark"] as const) {
  test(`every picture leaves the pages readable (V72, ${mode})`, async ({ page, setTheme }) => {
    await page.addInitScript(() => {
      localStorage.clear();
    });
    for (const background of PICTURES) {
      // The sharp picture is the hardest one to read a text on.
      await setTheme({ mode, background, blur: "none" });
      await page.goto("/my-day");
      await expect(page.locator("[data-backdrop]")).toHaveAttribute("data-backdrop", background);
      await expect(page.getByRole("region", { name: "Heute", exact: true })).toBeVisible();
      await expectNoAccessibilityViolations(page);
      expect(await pageOverflow(page)).toBe(0);
    }
  });
}

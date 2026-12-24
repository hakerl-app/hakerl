import {
  expectNoAccessibilityViolations,
  pageOverflow,
  tooSmallTargets,
} from "../support/checks.js";
import { CSRF, expect, MEMBER, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// Approvals (D13) with two people: one asks, the other finds the request in "Mein Tag",
// refuses with a reason, and the first one sees the answer without loading the page again.

test("a person is asked for a yes or no and answers from „Mein Tag“ (D13)", async ({
  page,
  account,
  browser,
  baseURL,
  setTheme,
}, testInfo) => {
  await setTheme({ template: "stahlblau", mode: "light" });
  const directory = (await (await account.api.get("/api/directory/users")).json()) as {
    id: string;
    name: string;
  }[];
  const max = directory.find((person) => person.name === MEMBER.name)?.id ?? "";
  const project = (await (
    await account.api.post("/api/projects", {
      data: { name: `Freigabe ${testInfo.project.name} ${Date.now()}`, visibility: "PRIVATE" },
    })
  ).json()) as { id: string };
  // Reading is enough to decide.
  await account.api.put(`/api/projects/${project.id}/shares`, {
    data: { users: [{ userId: max, role: "READ" }] },
  });
  const title = `Angebot freigeben ${Date.now()}`;
  const task = (await (
    await account.api.post(`/api/projects/${project.id}/tasks`, { data: { title } })
  ).json()) as { id: string };

  await page.goto(`/tasks/${task.id}`);
  await page.getByRole("button", { name: "Um Freigabe bitten" }).click();
  const who = page.getByRole("combobox", { name: "Wer entscheidet?" });
  await expectNoAccessibilityViolations(page);
  await choose(who, MEMBER.name);
  await page
    .getByRole("textbox", { name: "Was soll entschieden werden? (optional)" })
    .fill("Passt der Preis?");
  await page.getByRole("button", { name: "Bitte senden" }).click();
  const open = page.getByRole("region", { name: `Wartet auf die Freigabe von ${MEMBER.name}` });
  await expect(open).toBeVisible();
  await expect(open).toBeFocused();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);

  const context = await browser.newContext({
    ...(baseURL ? { baseURL } : {}),
    extraHTTPHeaders: CSRF,
    viewport: page.viewportSize(),
  });
  try {
    await context.request.post("/api/auth/login", {
      data: { email: MEMBER.email, password: MEMBER.password },
    });
    const other = await context.newPage();
    await other.goto("/my-day");
    const waiting = other.getByRole("region", { name: /Wartet auf deine Freigabe/ });
    const link = waiting.getByRole("link", { name: new RegExp(title) });
    await expect(link).toContainText("Passt der Preis?");
    await expectNoAccessibilityViolations(other);
    expect(await tooSmallTargets(other)).toEqual([]);
    expect(await pageOverflow(other)).toBeLessThanOrEqual(0);
    await link.click();
    const mine = other.getByRole("region", { name: "Deine Freigabe ist gefragt" });
    await mine.getByRole("button", { name: "Ablehnen" }).click();
    const remark = mine.getByRole("textbox", { name: /^Anmerkung/ });
    await expect(remark).toBeFocused();
    await expectNoAccessibilityViolations(other);
    await remark.fill("Zu teuer");
    await mine.getByRole("button", { name: "Ablehnen" }).click();
    await expect(
      other.getByRole("region", { name: "Freigabe", exact: true }).getByText("Abgelehnt"),
    ).toBeVisible();
  } finally {
    await context.close();
  }

  // The live connection brings the answer to who asked.
  const section = page.getByRole("region", { name: "Freigabe", exact: true });
  await expect(section.getByText("Anmerkung: Zu teuer")).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Um Freigabe bitten" })).toBeVisible();
  await page.goto(`/projects/${project.id}`);
  await expect(page.locator("[data-approval=REFUSED]")).toHaveText("Abgelehnt");
});

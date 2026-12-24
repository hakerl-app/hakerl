import type { APIRequestContext } from "@playwright/test";

import { expectNoAccessibilityViolations, tooSmallTargets } from "../support/checks.js";
import { expect, test } from "../support/fixtures.js";
import { choose } from "../support/select.js";

// C9 in the browser: a project is put under another one in its settings; it then stands under
// it in the sidebar and on the page "Projekte und Listen", and names it below its title.

async function makeProject(api: APIRequestContext, name: string) {
  return (
    (await (await api.post("/api/projects", { data: { name, visibility: "PRIVATE" } })).json()) as {
      id: string;
    }
  ).id;
}

test("a project is put under another one and stands under it (C9)", async ({
  page,
  account,
}, testInfo) => {
  const phone = testInfo.project.name === "phone";
  const stamp = `${testInfo.project.name} ${String(Date.now())}`;
  const parentName = `Kunde ${stamp}`;
  const childName = `Website ${stamp}`;
  await makeProject(account.api, parentName);
  const child = await makeProject(account.api, childName);

  await page.goto(`/projects/${child}/settings`);
  const field = page.getByRole("combobox", { name: "Übergeordnetes Projekt" });
  await expect(field).toBeVisible();
  await expectNoAccessibilityViolations(page);
  expect(await tooSmallTargets(page)).toEqual([]);
  await choose(field, parentName);
  await expect(field).toContainText(parentName);

  // The page of the project names its parent below the title.
  await page.goto(`/projects/${child}`);
  await expect(page.getByRole("banner").getByText(`in ${parentName}`)).toBeVisible();

  // The sidebar (on a phone in the drawer) holds it under its parent.
  if (phone) await page.getByRole("button", { name: "Menü öffnen" }).click();
  const under = page
    .getByRole("navigation", { name: "Hauptmenü" })
    .getByRole("list", { name: `Unterprojekte von ${parentName}` });
  await expect(under.getByRole("link", { name: new RegExp(childName) })).toBeVisible();
  if (phone) await page.keyboard.press("Escape");

  // The page "Projekte und Listen" says where it lies.
  await page.goto("/projects");
  await expect(
    page.getByRole("link", { name: new RegExp(`${childName}.*in ${parentName}`) }),
  ).toBeVisible();

  // Back to the top.
  await page.goto(`/projects/${child}/settings`);
  await choose(
    page.getByRole("combobox", { name: "Übergeordnetes Projekt" }),
    "Keines (ganz oben)",
  );
  await page.goto(`/projects/${child}`);
  await expect(page.getByRole("banner").getByText(`in ${parentName}`)).toHaveCount(0);
});

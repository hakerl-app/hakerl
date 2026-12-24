import { DEFAULT_THEME, THEME_TEMPLATES } from "@hakerl/shared";
import { expect, it } from "vitest";

// Guard for the test setup: runtime values of the shared package must resolve from its sources,
// i.e. without building packages/shared first (a fresh checkout has no dist folder).
it("resolves runtime values of @hakerl/shared without a build", () => {
  expect(THEME_TEMPLATES.map((template) => template.id)).toContain(DEFAULT_THEME.template);
});

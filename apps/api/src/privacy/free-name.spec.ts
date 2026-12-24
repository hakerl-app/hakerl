import { TEMPLATE_NAME_MAX } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { freeName } from "./account-deletion.service.js";

// A template handed to the admin on the deletion of an account (I6) keeps its name, or gets a
// number when the admin has that name already. Whether a name is taken the database decides,
// with its own lower(); here a set stands in for it.

const takenIn = (names: readonly string[]) => {
  const taken = new Set(names.map((name) => name.toLowerCase()));
  return (candidate: string) => Promise.resolve(taken.has(candidate.toLowerCase()));
};

describe("a free name for a handed template", () => {
  it("keeps a free name and numbers a taken one", async () => {
    const isTaken = takenIn(["onboarding", "Onboarding (2)"]);
    expect(await freeName("Angebot", isTaken)).toBe("Angebot");
    expect(await freeName("ONBOARDING", isTaken)).toBe("ONBOARDING (3)");
  });

  it("stays within the length of a template name", async () => {
    const long = "x".repeat(TEMPLATE_NAME_MAX);
    const name = await freeName(long, takenIn([long]));
    expect(name).toHaveLength(TEMPLATE_NAME_MAX);
    expect(name.endsWith(" (2)")).toBe(true);
  });
});

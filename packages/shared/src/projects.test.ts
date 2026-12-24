import { describe, expect, it } from "vitest";

import { effectiveProjectRole, hasProjectRole, strongestRole } from "./projects.js";

const OWNER = "owner";
const OTHER = "other";
const team = { ownerId: OWNER, visibility: "TEAM", defaultRole: "EDIT" } as const;
const teamReadOnly = { ...team, defaultRole: "READ" } as const;
const priv = { ownerId: OWNER, visibility: "PRIVATE", defaultRole: "EDIT" } as const;

describe("effectiveProjectRole (SPEC 4.1)", () => {
  it("the owner is always the owner", () => {
    expect(effectiveProjectRole(team, OWNER, [])).toBe("OWNER");
    expect(effectiveProjectRole(priv, OWNER, ["READ"])).toBe("OWNER");
  });

  it("visibility Team: everybody may edit", () => {
    expect(effectiveProjectRole(team, OTHER, [])).toBe("EDIT");
  });

  it("visibility Team with default Nur lesen: everybody may read only", () => {
    expect(effectiveProjectRole(teamReadOnly, OTHER, [])).toBe("READ");
  });

  it("a share lifts a person above the read-only default", () => {
    expect(effectiveProjectRole(teamReadOnly, OTHER, ["EDIT"])).toBe("EDIT");
  });

  it("a weaker share does not lower the default role", () => {
    expect(effectiveProjectRole(team, OTHER, ["READ"])).toBe("EDIT");
  });

  it("visibility Privat: no access without a share", () => {
    expect(effectiveProjectRole(priv, OTHER, [])).toBeNull();
  });

  it("visibility Privat: a share with the person or one of their teams gives access", () => {
    expect(effectiveProjectRole(priv, OTHER, ["READ"])).toBe("READ");
    expect(effectiveProjectRole(priv, OTHER, ["READ", "EDIT"])).toBe("EDIT");
  });

  it("the default role of a private project gives nobody access", () => {
    expect(effectiveProjectRole({ ...priv, defaultRole: "EDIT" }, OTHER, [])).toBeNull();
  });
});

describe("hasProjectRole", () => {
  it("orders Nur lesen < Bearbeiten < Besitzer", () => {
    expect(hasProjectRole("OWNER", "EDIT")).toBe(true);
    expect(hasProjectRole("EDIT", "EDIT")).toBe(true);
    expect(hasProjectRole("READ", "EDIT")).toBe(false);
    expect(hasProjectRole("EDIT", "OWNER")).toBe(false);
    expect(hasProjectRole("READ", "READ")).toBe(true);
  });

  it("no role is never enough", () => {
    expect(hasProjectRole(null, "READ")).toBe(false);
  });

  it("strongestRole picks the highest", () => {
    expect(strongestRole([])).toBeNull();
    expect(strongestRole(["READ", "EDIT", "READ"])).toBe("EDIT");
  });
});

import { describe, expect, it } from "vitest";

import { mentions, scrubAccount } from "./scrub.js";

const GONE = "018f0000-0000-7000-8000-000000000001";
const STAYS = "018f0000-0000-7000-8000-000000000002";

describe("taking a deleted account out of stored JSON (I6)", () => {
  it("keeps a person in a list as an empty place, without id and name", () => {
    const before = [
      { id: GONE, name: "Max Steiner" },
      { id: STAYS, name: "Anna Kern" },
    ];
    expect(scrubAccount(before, GONE)).toEqual([
      { id: null, name: null },
      { id: STAYS, name: "Anna Kern" },
    ]);
  });

  it("takes the id out of a list of ids and empties any other value that is the id", () => {
    expect(scrubAccount({ assigneeIds: [GONE, STAYS], from: GONE, to: STAYS }, GONE)).toEqual({
      assigneeIds: [STAYS],
      from: null,
      to: STAYS,
    });
    expect(scrubAccount(GONE, GONE)).toBeNull();
  });

  it("takes out a share of the account, as the audit log keeps it", () => {
    const shares = { users: [`${GONE}:EDIT`, `${STAYS}:READ`], teams: [], one: `${GONE}:READ` };
    expect(scrubAccount(shares, GONE)).toEqual({ users: [`${STAYS}:READ`], teams: [], one: null });
    expect(mentions(scrubAccount(shares, GONE), GONE)).toBe(false);
  });

  it("keeps a text that only mentions the id, without the id", () => {
    const link = `https://hakerl.example/projects/p1/board?person=${GONE}`;
    const content = {
      description: `Board: ${link}`,
      links: [{ url: link, title: `Filter ${GONE}:x` }],
      tags: [`siehe ${GONE}`],
    };
    expect(scrubAccount(content, GONE)).toEqual({
      description: "Board: https://hakerl.example/projects/p1/board?person=",
      links: [{ url: "https://hakerl.example/projects/p1/board?person=", title: "Filter :x" }],
      tags: ["siehe "],
    });
    expect(mentions(scrubAccount(content, GONE), GONE)).toBe(false);
  });

  it("leaves everything else as it is, also deep inside", () => {
    const value = {
      title: "Router tauschen",
      count: 3,
      done: false,
      none: null,
      tasks: [{ assignees: [{ id: GONE, name: "Max Steiner", initials: "MS" }] }],
    };
    expect(scrubAccount(value, GONE)).toEqual({
      title: "Router tauschen",
      count: 3,
      done: false,
      none: null,
      tasks: [{ assignees: [{ id: null, name: null, initials: null }] }],
    });
    expect(mentions(value, GONE)).toBe(true);
    expect(mentions(scrubAccount(value, GONE), GONE)).toBe(false);
    expect(mentions(null, GONE)).toBe(false);
  });
});

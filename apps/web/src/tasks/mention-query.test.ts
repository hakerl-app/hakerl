import { describe, expect, it } from "vitest";

import { mentionQuery, mentionSuggestions } from "./mention-query";

const people = [
  { id: "1", name: "Anna Kern", initials: "AK" },
  { id: "2", name: "Max Steiner", initials: "MS" },
  { id: "3", name: "Martina Kern", initials: "MK" },
];

describe("mentionQuery (A11)", () => {
  it("finds the @ being typed before the cursor", () => {
    expect(mentionQuery("Hallo @ma", 9)).toEqual({ start: 6, query: "ma" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("(@Max St", 8)).toEqual({ start: 1, query: "Max St" });
    // Only the text before the cursor counts.
    expect(mentionQuery("Hallo @ma und mehr", 9)).toEqual({ start: 6, query: "ma" });
  });

  it("ignores e-mail addresses, other lines and long text after an @", () => {
    expect(mentionQuery("mail@example.com", 16)).toBeNull();
    expect(mentionQuery("ohne Zeichen", 5)).toBeNull();
    expect(mentionQuery("@Max\nneue Zeile", 15)).toBeNull();
    expect(mentionQuery(`@${"x".repeat(41)}`, 42)).toBeNull();
  });
});

describe("mentionSuggestions (A11)", () => {
  const names = (query: string) => mentionSuggestions(people, query).map((person) => person.name);

  it("matches the start of the name or of one of its words, whatever the case", () => {
    expect(names("")).toEqual(["Anna Kern", "Max Steiner", "Martina Kern"]);
    expect(names("ma")).toEqual(["Max Steiner", "Martina Kern"]);
    expect(names("KERN")).toEqual(["Anna Kern", "Martina Kern"]);
    expect(names("max st")).toEqual(["Max Steiner"]);
  });

  it("offers nothing once the name is complete or the text goes on", () => {
    expect(names("Max Steiner ")).toEqual([]);
    expect(names("Max hat gesagt")).toEqual([]);
    expect(names("xy")).toEqual([]);
  });

  it("shows at most six people", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      id: String(index),
      name: `Person ${index}`,
      initials: "P",
    }));
    expect(mentionSuggestions(many, "per")).toHaveLength(6);
  });
});

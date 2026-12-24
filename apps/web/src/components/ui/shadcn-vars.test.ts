import { describe, expect, it } from "vitest";

// Raw sources of every generated shadcn component.
const sources = import.meta.glob<string>("./*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("shadcn components", () => {
  it("never use var(--muted) or var(--accent) directly", () => {
    // Hakerl's --muted/--accent mean something else than shadcn's variables of the same name
    // (see src/styles/index.css). The Tailwind classes bg-muted, bg-accent etc. are fine.
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    for (const [file, source] of Object.entries(sources)) {
      expect(source.match(/var\(--(muted|accent)\s*[,)]/g) ?? [], file).toEqual([]);
    }
  });
});

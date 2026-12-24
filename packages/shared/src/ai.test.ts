import { describe, expect, it } from "vitest";

import {
  AI_DEFAULTS,
  AI_FUNCTIONS,
  aiBudgetState,
  aiCostUsd,
  firstSentences,
  setAiKeyRequestSchema,
  updateAiSettingsRequestSchema,
} from "./ai.js";

// Budget and cost of the AI (spec 6.2, a "Fachregel" of section 4: KI-Budget).

describe("AI budget", () => {
  it("warns from 80 % and is reached at 100 %", () => {
    expect(aiBudgetState(0, 20)).toBe("OK");
    expect(aiBudgetState(15.99, 20)).toBe("OK");
    expect(aiBudgetState(16, 20)).toBe("WARNING");
    expect(aiBudgetState(19.999999, 20)).toBe("WARNING");
    expect(aiBudgetState(20, 20)).toBe("REACHED");
    expect(aiBudgetState(25, 20)).toBe("REACHED");
  });

  it("is reached at once with a budget of 0", () => {
    expect(aiBudgetState(0, 0)).toBe("REACHED");
  });
});

describe("AI cost", () => {
  it("is tokens times the price per million, input and output apart", () => {
    const sonnet = AI_DEFAULTS.prices["claude-sonnet-5-5"];
    expect(aiCostUsd({ input: 1_000_000, output: 0 }, sonnet)).toBe(2);
    expect(aiCostUsd({ input: 0, output: 1_000_000 }, sonnet)).toBe(10);
    expect(aiCostUsd({ input: 1200, output: 800 }, sonnet)).toBeCloseTo(0.0104, 10);
    const haiku = AI_DEFAULTS.prices["claude-haiku-5-5"];
    expect(aiCostUsd({ input: 5000, output: 400 }, haiku)).toBeCloseTo(0.0007, 10);
    expect(aiCostUsd({ input: 0, output: 0 }, haiku)).toBe(0);
  });
});

describe("AI defaults", () => {
  it("name a model with a price for every function", () => {
    for (const fn of AI_FUNCTIONS) {
      const model = AI_DEFAULTS.models[fn];
      expect(Object.keys(AI_DEFAULTS.prices)).toContain(model);
    }
    expect(AI_DEFAULTS.monthlyBudgetUsd).toBe(20);
    expect(AI_DEFAULTS.dailyLimit).toBe(30);
    expect(AI_DEFAULTS.maxInputChars).toBe(8000);
  });
});

describe("AI settings input", () => {
  it("takes changes one at a time", () => {
    expect(updateAiSettingsRequestSchema.parse({})).toEqual({});
    expect(updateAiSettingsRequestSchema.parse({ enabled: true, monthlyBudgetUsd: 12.5 })).toEqual({
      enabled: true,
      monthlyBudgetUsd: 12.5,
    });
  });

  it("changes the model of some functions only: the others keep theirs (K11, K15)", () => {
    expect(updateAiSettingsRequestSchema.parse({ models: { SHRED: "claude-sonnet-5-5" } })).toEqual(
      { models: { SHRED: "claude-sonnet-5-5" } },
    );
  });

  it("refuses what makes no sense", () => {
    for (const bad of [
      { monthlyBudgetUsd: -1 },
      { monthlyBudgetUsd: 1.005 },
      { dailyLimit: 0 },
      { dailyLimit: 1.5 },
      { maxInputChars: 10 },
      { models: { UNKNOWN: "claude-sonnet-5-5" } },
      { models: { ELABORATE: "a b", PROJECT: "x", SUMMARY: "x", DAY_PLAN: "x" } },
      { prices: { "claude-sonnet-5-5": { input: -1, output: 1 } } },
      { prices: { "claude-sonnet-5-5": { input: 1 } } },
      { unknown: true },
    ]) {
      expect(updateAiSettingsRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("takes a key without blanks, trimmed", () => {
    expect(setAiKeyRequestSchema.parse({ apiKey: "  sk-ant-api03-0123456789abcdef  " })).toEqual({
      apiKey: "sk-ant-api03-0123456789abcdef",
    });
    for (const bad of ["", "kurz", "sk-ant api03 0123456789abcdef", "x".repeat(501)]) {
      expect(setAiKeyRequestSchema.safeParse({ apiKey: bad }).success).toBe(false);
    }
  });
});

describe("firstSentences (K17)", () => {
  it("keeps at most three sentences of a greeting and cuts the rest", () => {
    expect(
      firstSentences(
        "Guten Morgen! Drei Aufgaben sind überfällig. Im Eingang liegen zwei. Los geht’s.",
      ),
    ).toBe("Guten Morgen! Drei Aufgaben sind überfällig. Im Eingang liegen zwei.");
    expect(firstSentences("Antreten!  Zwei überfällig, null im Eingang …  Abmarsch!")).toBe(
      "Antreten! Zwei überfällig, null im Eingang … Abmarsch!",
    );
    expect(firstSentences("Ein Satz ohne Punkt")).toBe("Ein Satz ohne Punkt");
    expect(firstSentences("Er sagt: „Ruhe.“ Dann geht es los. Ja? Nein.")).toBe(
      "Er sagt: „Ruhe.“ Dann geht es los. Ja?",
    );
    expect(firstSentences("")).toBe("");
    // The day of a date and short abbreviations end no sentence (review of K17).
    expect(
      firstSentences(
        "Heute ist Montag, der 30. November. Drei Aufgaben sind überfällig. Zwei liegen im Eingang. Los.",
      ),
    ).toBe(
      "Heute ist Montag, der 30. November. Drei Aufgaben sind überfällig. Zwei liegen im Eingang.",
    );
    expect(firstSentences("Bitte z. B. den Router prüfen. Zwei. Drei. Vier.")).toBe(
      "Bitte z. B. den Router prüfen. Zwei. Drei.",
    );
    // A number at the end of a sentence still ends it.
    expect(firstSentences("Überfällig sind 2. Im Eingang liegen 3. Los. Gut.")).toBe(
      "Überfällig sind 2. Im Eingang liegen 3. Los.",
    );
  });
});

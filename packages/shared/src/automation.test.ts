import { describe, expect, it } from "vitest";

import { createRuleRequestSchema, ruleFeedsItself } from "./automation.js";

const label = "0190a000-0000-7000-8000-000000000001";
const other = "0190a000-0000-7000-8000-000000000002";
const max = "0190a000-0000-7000-8000-000000000003";
const lena = "0190a000-0000-7000-8000-000000000004";

// A rule must not set itself off again (E3, spec 4.20): an action that brings about
// exactly what the trigger waits for is refused when the rule is saved.
describe("ruleFeedsItself", () => {
  it("finds the action that brings about the trigger again", () => {
    expect(
      ruleFeedsItself({ kind: "LABEL_ADDED", labelId: label }, [
        { kind: "COMMENT", body: "Erst das." },
        { kind: "ADD_LABEL", labelId: label },
      ]),
    ).toBe(true);
    expect(
      ruleFeedsItself({ kind: "ASSIGNED", userId: null }, [{ kind: "ASSIGN", userId: lena }]),
    ).toBe(true);
    expect(ruleFeedsItself({ kind: "CHECKED_OFF" }, [{ kind: "CHECK_OFF" }])).toBe(true);
    expect(
      ruleFeedsItself({ kind: "PRIORITY_SET", priority: "HIGH" }, [
        { kind: "SET_PRIORITY", priority: "HIGH" },
      ]),
    ).toBe(true);
  });

  it("lets everything else pass", () => {
    expect(
      ruleFeedsItself({ kind: "LABEL_ADDED", labelId: label }, [
        { kind: "ADD_LABEL", labelId: other },
        { kind: "REMOVE_LABEL", labelId: label },
      ]),
    ).toBe(false);
    expect(
      ruleFeedsItself({ kind: "ASSIGNED", userId: max }, [{ kind: "ASSIGN", userId: lena }]),
    ).toBe(false);
    expect(
      ruleFeedsItself({ kind: "PRIORITY_SET", priority: "HIGH" }, [
        { kind: "SET_PRIORITY", priority: "LOW" },
      ]),
    ).toBe(false);
    // A new task is never made by a rule.
    expect(
      ruleFeedsItself({ kind: "TASK_CREATED" }, [
        { kind: "CHECK_OFF" },
        { kind: "ASSIGN", userId: max },
      ]),
    ).toBe(false);
  });
});

describe("createRuleRequestSchema", () => {
  it("wants a name, a known trigger and one to three actions", () => {
    const trigger = { kind: "CHECKED_OFF" };
    const actions = [{ kind: "COMMENT", body: "Fertig." }];
    expect(createRuleRequestSchema.safeParse({ name: "Fertig", trigger, actions }).success).toBe(
      true,
    );
    expect(createRuleRequestSchema.safeParse({ name: " ", trigger, actions }).success).toBe(false);
    expect(
      createRuleRequestSchema.safeParse({ name: "X", trigger: { kind: "OPENED" }, actions })
        .success,
    ).toBe(false);
    expect(createRuleRequestSchema.safeParse({ name: "X", trigger, actions: [] }).success).toBe(
      false,
    );
    expect(
      createRuleRequestSchema.safeParse({
        name: "X",
        trigger,
        actions: [...actions, ...actions, ...actions, ...actions],
      }).success,
    ).toBe(false);
  });
});

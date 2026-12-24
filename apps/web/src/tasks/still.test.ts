import { describe, expect, it, vi } from "vitest";

import { type StillProps, staysSame } from "./still";

const mutate = vi.fn();
const task = { id: "1" } as StillProps["task"];
const update = (values: object = {}) =>
  ({ mutate, status: "idle", variables: undefined, ...values }) as unknown as StillProps["update"];

describe("staysSame", () => {
  const before: StillProps = { task, minute: 5, update: update() };

  it("keeps a row while nothing in it changed", () => {
    expect(staysSame(before, { task, minute: 5, update: update() })).toBe(true);
  });

  it("draws it again for a changed task, a change on its way and the next minute", () => {
    expect(staysSame(before, { ...before, task: { ...task, title: "Neu" } })).toBe(false);
    expect(staysSame(before, { ...before, update: update({ status: "pending" }) })).toBe(false);
    expect(staysSame(before, { ...before, minute: 6 })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";

import { nameOf, periodOf, readPeriod } from "./period";

describe("periods of the reports (A19)", () => {
  it("are whole months and years, also over the turn of the year and in February", () => {
    expect(periodOf("month", "2026-12-23")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodOf("lastMonth", "2027-01-31")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodOf("lastMonth", "2028-03-31")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodOf("year", "2026-12-23")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodOf("lastYear", "2026-12-23")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("are recognised by their days", () => {
    expect(nameOf({ from: "2026-12-01", to: "2026-12-31" }, "2026-12-23")).toBe("month");
    expect(nameOf({ from: "2026-12-01", to: "2026-12-30" }, "2026-12-23")).toBe("own");
  });

  it("come from the address, and are this month when it cannot be read", () => {
    const month = { from: "2026-12-01", to: "2026-12-31" };
    expect(readPeriod("2026-02-01", "2026-02-10", "2026-12-23")).toEqual({
      from: "2026-02-01",
      to: "2026-02-10",
    });
    expect(readPeriod(null, null, "2026-12-23")).toEqual(month);
    expect(readPeriod("2026-02-30", "2026-03-01", "2026-12-23")).toEqual(month);
  });
});

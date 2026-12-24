// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The security rules nginx sends with every page (apps/web/nginx/security-headers.conf).

const conf = readFileSync(
  fileURLToPath(new URL("../nginx/security-headers.conf", import.meta.url)),
  "utf8",
);
const header = (name: string) => new RegExp(`add_header ${name} "([^"]*)"`).exec(conf)?.[1] ?? "";

describe("the security headers", () => {
  it("allow the microphone to the own page only, for the speech input (K12)", () => {
    const policy = header("Permissions-Policy");
    expect(policy).toContain("microphone=(self)");
    for (const feature of ["camera", "geolocation", "payment", "usb"]) {
      expect(policy).toContain(`${feature}=()`);
    }
  });

  it("keep workers to the own origin: the confetti runs without one (J6)", () => {
    expect(header("Content-Security-Policy")).toContain("worker-src 'self'");
  });
});

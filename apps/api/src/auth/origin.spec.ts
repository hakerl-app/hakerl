import { describe, expect, it } from "vitest";

import { expectedOrigin } from "./origin.js";

// The own origin for the CSRF check and the live connection (D6), by the rules of Express for
// req.protocol and req.host with a hop count in "trust proxy".

describe("expectedOrigin", () => {
  const forwarded = {
    host: "api:3000",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "hakerl.example.org",
  };

  it("takes the forwarded protocol and host from a trusted proxy", () => {
    expect(expectedOrigin(forwarded, false, 1)).toBe("https://hakerl.example.org");
    // A list: the first value is the one the client used.
    expect(
      expectedOrigin(
        { ...forwarded, "x-forwarded-proto": "https, http", "x-forwarded-host": "a.example, b" },
        false,
        2,
      ),
    ).toBe("https://a.example");
  });

  it("reads a forwarded WebSocket protocol as the protocol of the page", () => {
    expect(expectedOrigin({ ...forwarded, "x-forwarded-proto": "ws" }, false, 1)).toBe(
      "http://hakerl.example.org",
    );
    expect(expectedOrigin({ ...forwarded, "x-forwarded-proto": "wss" }, false, 1)).toBe(
      "https://hakerl.example.org",
    );
  });

  it("ignores forwarded headers without a trusted proxy", () => {
    expect(expectedOrigin(forwarded, false, 0)).toBe("http://api:3000");
    expect(expectedOrigin(forwarded, true, 0)).toBe("https://api:3000");
  });

  it("falls back to the connection and the Host header where nothing is forwarded", () => {
    expect(expectedOrigin({ host: "localhost:8080" }, false, 1)).toBe("http://localhost:8080");
    expect(expectedOrigin({ host: "hakerl.lan" }, true, 1)).toBe("https://hakerl.lan");
    expect(expectedOrigin({}, false, 1)).toBeNull();
  });
});

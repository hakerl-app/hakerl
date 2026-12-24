import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "shared",
    // Slower on the two cores of the CI runner, which shares them among three workers.
    testTimeout: process.env["CI"] ? 30_000 : 5000,
    hookTimeout: process.env["CI"] ? 60_000 : 10_000,
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});

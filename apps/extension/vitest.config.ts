import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "extension",
    // Slower on the two cores of the CI runner, which shares them among three workers.
    testTimeout: process.env["CI"] ? 30_000 : 5000,
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});

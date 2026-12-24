import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";

export default defineProject({
  // Consume workspace packages straight from their TypeScript sources, so tests need no build.
  // API tests run in the node environment, which resolves with the "ssr" settings.
  ssr: {
    resolve: { conditions: ["@hakerl/source", ...defaultServerConditions] },
  },
  test: {
    name: "api",
    // Slower on the two cores of the CI runner, which shares them among three workers.
    testTimeout: process.env["CI"] ? 30_000 : 5000,
    hookTimeout: process.env["CI"] ? 60_000 : 10_000,
    environment: "node",
    include: ["src/**/*.spec.ts", "test/**/*.spec.ts"],
    // Runs once: migrates the template test database (see test/global-setup.ts).
    globalSetup: ["./test/global-setup.ts"],
    // Runs in every worker before each test file: selects this worker's own database.
    setupFiles: ["./test/setup-database.ts"],
    env: {
      NODE_ENV: "test",
    },
  },
});

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Every workspace package with a vitest/vite config is one test project.
    projects: ["packages/*", "apps/*"],
  },
});

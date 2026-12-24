/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions, defineConfig, type Plugin } from "vite";

// Where the dev and preview servers forward /api to. `xfwd` passes the browser's host on as
// X-Forwarded-Host (Vite replaces the Host header); the API needs it for its origin check.
const apiProxy = {
  // ws: the live connection (D6) at /api/live goes through as well.
  "/api": {
    target: process.env["API_PROXY_TARGET"] ?? "http://localhost:3000",
    xfwd: true,
    ws: true,
  },
};

/**
 * Writes /app-files.json: every file the app needs to open without a connection (H2). The page
 * puts them into a cache when "Offline-Nutzung" is on (src/offline/app-files.ts).
 */
const appFiles = (): Plugin => ({
  name: "hakerl-app-files",
  generateBundle(_, bundle) {
    const built = Object.keys(bundle).filter((file) => /^assets\/.+(?<!\.map)$/.test(file));
    this.emitFile({
      type: "asset",
      fileName: "app-files.json",
      source: JSON.stringify([
        ...built.map((file) => `/${file}`).sort(),
        "/favicon.svg",
        "/manifest.webmanifest",
        "/manifest.en.webmanifest",
        "/theme-boot.js",
      ]),
    });
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), appFiles()],
  resolve: {
    // Consume workspace packages straight from their TypeScript sources.
    conditions: ["@hakerl/source", ...defaultClientConditions],
    // Honour the "@/*" alias from tsconfig.app.json (built into Vite 8).
    tsconfigPaths: true,
  },
  ssr: {
    // The same for tests that run in the node environment (no browser conditions there).
    resolve: { conditions: ["@hakerl/source", ...defaultServerConditions] },
  },
  server: {
    // `pnpm dev`: the API runs on port 3000, the browser only talks to this dev server.
    proxy: apiProxy,
  },
  preview: {
    // `vite preview` (end-to-end tests): same origin for web and API, like nginx in production.
    proxy: apiProxy,
  },
  build: {
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks next to the small, frequently changing app chunk.
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              priority: 2,
            },
            { name: "vendor", test: /node_modules[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  test: {
    name: "web",
    // Slower on the two cores of the CI runner, which shares them among three workers.
    testTimeout: process.env["CI"] ? 30_000 : 5000,
    hookTimeout: process.env["CI"] ? 60_000 : 10_000,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});

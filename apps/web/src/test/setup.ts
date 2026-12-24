import "@testing-library/jest-dom/vitest";

import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

import "./language";
import i18n from "@/i18n";

import { mockApi } from "./api-mock";
import { FakeWebSocket } from "./fake-websocket";

// The runner of the CI has two cores for three workers: what a test waits for (a page loaded
// on demand) may take longer there than the second that is plenty on a developer's machine.
if (process.env["CI"]) configure({ asyncUtilTimeout: 5000 });

// jsdom draws nothing; without this it warns on every try (the confetti of J6 asks first).
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = () => null;
}

// Every test starts signed in against an in-memory API; tests replace it with mockApi(...).
// The live connection (D6) never leaves the test: a socket that only a test opens.
beforeEach(() => {
  mockApi();
  FakeWebSocket.made = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
});

// Vitest runs without globals, so React Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // Some test files opt into the node environment, where there is no DOM to reset.
  if (typeof document === "undefined") return;
  localStorage.clear();
  sessionStorage.clear();
  if (i18n.language !== "de") void i18n.changeLanguage("de");
  document.documentElement.removeAttribute("data-template");
  document.documentElement.removeAttribute("data-mode");
});

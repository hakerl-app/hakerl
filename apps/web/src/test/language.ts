// Imported before the app in setup.ts: jsdom speaks "en-US", the tests read German.
if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "language", { value: "de-AT", configurable: true });
}

/**
 * Registers the service worker of the installed app (H1, public/sw.js) in production builds.
 * It only shows a page of its own while the server cannot be reached; without it the app
 * works just the same.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // No service worker (private window, blocked storage): nothing depends on it.
    });
  });
}

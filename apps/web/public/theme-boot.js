/*
 * Sets the theme attributes on <html> before the first paint (no flash of the wrong theme), and
 * the language with its manifest (J8).
 * Loaded as a classic, render-blocking external script: the production CSP is script-src 'self',
 * so this must not be inlined. Keep the storage keys and values in sync with src/theme/theme.ts
 * (src/theme/theme-boot.test.ts checks that).
 */
(function () {
  try {
    var root = document.documentElement;
    var template = localStorage.getItem("hakerl.template");
    var mode = localStorage.getItem("hakerl.mode");
    if (template && /^[a-z][a-z0-9-]*$/.test(template))
      root.setAttribute("data-template", template);
    if (mode === "light" || mode === "dark") root.setAttribute("data-mode", mode);
  } catch {
    /* Storage is blocked: keep the defaults (standard template, system mode). */
  }
  var language = null;
  try {
    language = localStorage.getItem("hakerl.language");
  } catch {
    /* Storage is blocked: the language of the browser counts. */
  }
  if (language !== "de" && language !== "en") language = navigator.language || "";
  if (/^en\b/i.test(language)) {
    document.documentElement.lang = "en-GB";
    var manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) manifest.setAttribute("href", "/manifest.en.webmanifest");
  }
})();

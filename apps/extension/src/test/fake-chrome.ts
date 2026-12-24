/**
 * A stand-in for the part of the `chrome` namespace the extension uses (F7): local storage,
 * host permissions and the language of the browser. Tests install it on `globalThis`.
 */
export interface FakeChrome {
  readonly stored: Record<string, unknown>;
  readonly granted: Set<string>;
  language: string;
}

export function installFakeChrome(language = "de-AT"): FakeChrome {
  const state: FakeChrome = { stored: {}, granted: new Set(), language };
  const local = {
    get: (key: string) => Promise.resolve(key in state.stored ? { [key]: state.stored[key] } : {}),
    set: (items: Record<string, unknown>) => {
      Object.assign(state.stored, structuredClone(items));
      return Promise.resolve();
    },
    remove: (keys: string | string[]) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete state.stored[key];
      }
      return Promise.resolve();
    },
  };
  const fake = {
    storage: { local },
    permissions: {
      contains: ({ origins = [] }: { origins?: string[] }) =>
        Promise.resolve(origins.every((origin) => state.granted.has(origin))),
    },
    i18n: { getUILanguage: () => state.language },
  };
  (globalThis as { chrome?: unknown }).chrome = fake;
  return state;
}

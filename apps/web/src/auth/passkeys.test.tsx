import type { PasskeyInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { forgetForOffer, heldForOffer } from "./passkey-memory";
import { passkeyWay } from "./passkey-way";

// Signing in with a passkey (I13). The device is a stand-in: jsdom has none.
const device = vi.hoisted(() => ({
  supported: true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  platform: true,
}));
vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => device.supported,
  startAuthentication: device.startAuthentication,
  startRegistration: device.startRegistration,
  platformAuthenticatorIsAvailable: () => Promise.resolve(device.platform),
}));

const HERE = window.location.origin;
const LAPTOP: PasskeyInfo = {
  id: "0199f0a0-0000-7000-8000-0000000000a1",
  name: "Laptop",
  createdAt: "2026-12-01T10:00:00.000Z",
  lastUsedAt: null,
};

beforeEach(() => {
  device.supported = true;
  device.platform = true;
  localStorage.clear();
  forgetForOffer();
  device.startAuthentication.mockReset().mockResolvedValue({ id: "answer" });
  device.startRegistration.mockReset().mockResolvedValue({ id: "new" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("login page: Mit Passkey anmelden (I13)", () => {
  const login = (origin: string | null) =>
    mockApi({
      me: null,
      handler: (call) => {
        if (call.path === "/auth/options") {
          return { body: { microsoft: false, passkeyOrigin: origin } };
        }
        if (call.path === "/auth/passkeys/login/options") return { body: { challenge: "c" } };
        if (call.path === "/auth/passkeys/login") return { body: TEST_USER };
        return undefined;
      },
    });

  it("asks the device, signs in and opens the page named before", async () => {
    const user = userEvent.setup();
    const api = login(HERE);
    const { router } = renderApp("/planned");
    await user.click(await screen.findByRole("button", { name: "Mit Passkey anmelden" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/planned");
    });
    expect(device.startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: "c" } });
    expect(api.calls.find((call) => call.path === "/auth/passkeys/login")?.body).toEqual({
      credential: { id: "answer" },
    });
  });

  it("stays on the page when the device says no", async () => {
    const user = userEvent.setup();
    login(HERE);
    device.startAuthentication.mockRejectedValue(new DOMException("no", "NotAllowedError"));
    renderApp("/login");
    await user.click(await screen.findByRole("button", { name: "Mit Passkey anmelden" }));
    expect(await screen.findByText(/Das Gerät hat nicht zugestimmt/)).toBeVisible();
    expect(screen.getByLabelText("Passwort")).toBeVisible();
  });

  it.each([
    ["no address", null, true],
    ["another address", "https://hakerl.example.at", true],
    ["a browser without passkeys", HERE, false],
  ])("offers nothing with %s", async (_why, origin, supported) => {
    device.supported = supported;
    const api = login(origin);
    renderApp("/login");
    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await waitFor(() => {
      expect(api.calls.some((call) => call.path === "/auth/options")).toBe(true);
    });
    expect(screen.queryByRole("button", { name: "Mit Passkey anmelden" })).toBeNull();
  });
});

describe("Einstellungen → Sicherheit: Passkeys (I13)", () => {
  function security(origin: string | null, passkeys: PasskeyInfo[] = []) {
    let list = passkeys;
    return mockApi({
      handler: (call) => {
        if (call.path === "/auth/passkeys/options") return { body: { challenge: "c" } };
        if (call.path === "/auth/passkeys" && call.method === "POST") {
          list = [...list, { ...LAPTOP, id: "neu", name: (call.body as { name: string }).name }];
          return { status: 201, body: list.at(-1) };
        }
        if (call.path === "/auth/passkeys") return { body: { passkeys: list, origin } };
        if (call.path === `/auth/passkeys/${LAPTOP.id}/delete`) {
          if ((call.body as { password: string }).password !== "richtig") {
            return { status: 400, body: { statusCode: 400, code: "WRONG_PASSWORD", message: "" } };
          }
          list = [];
          return { status: 204, body: undefined };
        }
        return undefined;
      },
    });
  }

  it("adds one after the password", async () => {
    const user = userEvent.setup();
    const api = security(HERE);
    renderApp("/settings/security");
    await user.click(await screen.findByRole("button", { name: "Passkey anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Passkey anlegen" });
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Handy");
    await user.type(within(dialog).getByLabelText("Dein Passwort"), "geheim");
    await user.click(within(dialog).getByRole("button", { name: "Weiter" }));
    expect(await screen.findByText("Handy")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls.find((call) => call.path === "/auth/passkeys/options")?.body).toEqual({
      password: "geheim",
    });
  });

  it("deletes one after the password, and says when it was wrong", async () => {
    const user = userEvent.setup();
    security(HERE, [LAPTOP]);
    renderApp("/settings/security");
    await user.click(await screen.findByRole("button", { name: "Löschen: Laptop" }));
    const dialog = await screen.findByRole("dialog", { name: "Passkey „Laptop“ löschen?" });
    const password = within(dialog).getByLabelText("Dein Passwort");
    await user.type(password, "falsch");
    await user.click(within(dialog).getByRole("button", { name: "Löschen" }));
    expect(await within(dialog).findByRole("alert")).not.toBeEmptyDOMElement();
    await user.clear(password);
    await user.type(password, "richtig");
    await user.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(screen.queryByText("Laptop")).toBeNull();
    });
  });

  it.each([
    [null, true, /Das braucht eine eigene Adresse mit https/],
    ["https://hakerl.example.at", true, /Das geht nur unter https:\/\/hakerl.example.at/],
    [HERE, false, /Dieser Browser kann keine Passkeys/],
  ])("says why it does not work here (%s)", async (origin, supported, text) => {
    device.supported = supported;
    security(origin);
    renderApp("/settings/security");
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Passkey anlegen" })).toBeNull();
  });
});

describe("the words of the device (I13)", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Safari/604.1";
  it.each([
    ["an iPhone 14 Pro Max", IPHONE, 5, 430, 932, "faceId"],
    ["an iPhone held on its side", IPHONE, 5, 844, 390, "faceId"],
    ["an iPhone with a home button", IPHONE, 5, 375, 667, "touchId"],
    ["an iPad", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, 820, 1180, "faceOrTouchId"],
    ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, 1512, 982, "touchId"],
    ["Android", "Mozilla/5.0 (Linux; Android 16; Pixel 9)", 5, 412, 915, "android"],
    ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, 1920, 1080, "hello"],
    ["Linux", "Mozilla/5.0 (X11; Linux x86_64)", 0, 1920, 1080, "passkey"],
  ])("names the way of %s", (_name, userAgent, maxTouchPoints, width, height, way) => {
    expect(passkeyWay({ userAgent, maxTouchPoints, width, height })).toBe(way);
  });

  it("stand on the login page, and come first once this browser has used it", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    vi.spyOn(window.screen, "width", "get").mockReturnValue(430);
    vi.spyOn(window.screen, "height", "get").mockReturnValue(932);
    mockApi({
      me: null,
      handler: (call) =>
        call.path === "/auth/options"
          ? { body: { microsoft: false, passkeyOrigin: HERE } }
          : undefined,
    });
    const first = renderApp("/login");
    const button = await screen.findByRole("button", { name: "Mit Face ID anmelden" });
    const email = screen.getByLabelText("E-Mail-Adresse");
    expect(email.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    first.unmount();

    localStorage.setItem("hakerl:passkey-used:v1", "1");
    renderApp("/login");
    const known = await screen.findByRole("button", { name: "Mit Face ID anmelden" });
    expect(screen.getByLabelText("E-Mail-Adresse").compareDocumentPosition(known)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });
});

describe("the offer after signing in with the password (I13)", () => {
  const PASSWORD = "ein-langes-passwort";
  function signInApi(origin: string | null) {
    const api = mockApi({
      me: null,
      handler: (call) => {
        if (call.path === "/auth/options") {
          return { body: { microsoft: false, passkeyOrigin: origin } };
        }
        if (call.path === "/auth/login") {
          api.setMe(TEST_USER);
          return { body: TEST_USER };
        }
        if (call.path === "/auth/passkeys/options") return { body: { challenge: "c" } };
        if (call.path === "/auth/passkeys") return { status: 201, body: LAPTOP };
        return undefined;
      },
    });
    return api;
  }
  async function signIn(user: ReturnType<typeof userEvent.setup>) {
    renderApp("/planned");
    await user.type(await screen.findByLabelText("E-Mail-Adresse"), TEST_USER.email);
    await user.type(screen.getByLabelText("Passwort"), PASSWORD);
    await user.click(screen.getByRole("button", { name: "Anmelden" }));
  }
  const offer = () => screen.findByRole("dialog", { name: /^Nächstes Mal mit .* anmelden\?$/ });

  it("makes a passkey with one tap, without asking for the password again", async () => {
    const user = userEvent.setup();
    const api = signInApi(HERE);
    await signIn(user);
    const dialog = await offer();
    await user.click(within(dialog).getByRole("button", { name: /einrichten$/ }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.calls.find((call) => call.path === "/auth/passkeys/options")?.body).toEqual({
      password: PASSWORD,
    });
    expect(device.startRegistration).toHaveBeenCalledOnce();
    // The password is gone, and nothing of it was ever stored.
    expect(heldForOffer(TEST_USER.email)).toBeNull();
    for (const store of [localStorage, sessionStorage]) {
      expect(JSON.stringify(store)).not.toContain(PASSWORD);
    }
  });

  it("asks once: after „Nicht jetzt“ never again on this device", async () => {
    const user = userEvent.setup();
    const api = signInApi(HERE);
    await signIn(user);
    await user.click(within(await offer()).getByRole("button", { name: "Nicht jetzt" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(heldForOffer(TEST_USER.email)).toBeNull();
    expect(api.calls.some((call) => call.path === "/auth/passkeys/options")).toBe(false);
    expect(localStorage.getItem("hakerl:passkey-asked:v1")).toBe(TEST_USER.id);
  });

  it("stays open when the device says no, and takes one that is there already as done", async () => {
    const user = userEvent.setup();
    signInApi(HERE);
    device.startRegistration.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    await signIn(user);
    const dialog = await offer();
    await user.click(within(dialog).getByRole("button", { name: /einrichten$/ }));
    expect(await within(dialog).findByText(/Das Gerät hat nicht zugestimmt/)).toBeVisible();
    const known = new Error("known");
    known.name = "InvalidStateError";
    device.startRegistration.mockRejectedValueOnce(known);
    await user.click(within(dialog).getByRole("button", { name: /einrichten$/ }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it.each([
    ["another address", "https://hakerl.example.at", true],
    ["a device that cannot check the person", HERE, false],
  ])("offers nothing with %s, and keeps no password", async (_why, origin, platform) => {
    const user = userEvent.setup();
    device.platform = platform;
    signInApi(origin);
    await signIn(user);
    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeVisible();
    await waitFor(() => {
      expect(heldForOffer(TEST_USER.email)).toBeNull();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

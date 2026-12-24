import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { signOut } from "@/test/sign-out";

import { forgetSignInPassword, heldSignInPassword, holdSignInPassword } from "./sign-in-password";

const signedOut = { me: null } as const;

afterEach(() => {
  // The page keeps a temporary password in memory for one step (V14); no test leaves one.
  forgetSignInPassword();
});

describe("sign-in page (I2)", () => {
  it("sends visitors without a session to the sign-in page and back to where they wanted to go", async () => {
    const user = userEvent.setup();
    const api = mockApi({
      ...signedOut,
      handler: (call) => {
        if (call.path === "/auth/login") {
          api.setMe(TEST_USER);
          return { body: TEST_USER };
        }
        return undefined;
      },
    });
    renderApp("/planned");

    expect(await screen.findByRole("heading", { level: 1, name: "Anmelden" })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe("Anmelden – Hakerl");
    });
    expect(screen.queryByRole("navigation", { name: "Hauptmenü" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("E-Mail-Adresse"), "anna@example.com");
    await user.type(screen.getByLabelText("Passwort"), "ein-langes-passwort");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Geplant" })).toBeInTheDocument();
    expect(api.calls).toContainEqual({
      method: "POST",
      path: "/auth/login",
      body: { email: "anna@example.com", password: "ein-langes-passwort" },
    });
  });

  it.each([
    [401, { code: "INVALID_CREDENTIALS" }, "E-Mail-Adresse oder Passwort ist falsch."],
    [
      429,
      { code: "ACCOUNT_LOCKED", retryAfterSeconds: 840 },
      "Zu viele Fehlversuche. Das Konto ist noch 14 Minuten gesperrt.",
    ],
    [403, { code: "ACCOUNT_DISABLED" }, "Dieses Konto ist gesperrt. Wende dich an einen Admin."],
    [
      429,
      { message: "ThrottlerException: Too Many Requests" },
      "Zu viele Versuche. Bitte warte eine Minute.",
    ],
  ])("explains a refused sign-in (%i %o)", async (status, body, message) => {
    const user = userEvent.setup();
    mockApi({
      ...signedOut,
      handler: (call) =>
        call.path === "/auth/login" ? { status, body: { statusCode: status, ...body } } : undefined,
    });
    renderApp("/login");

    await user.type(await screen.findByLabelText("E-Mail-Adresse"), "anna@example.com");
    await user.type(screen.getByLabelText("Passwort"), "falsch");
    await user.click(screen.getByRole("button", { name: "Anmelden" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("heading", { level: 1, name: "Anmelden" })).toBeInTheDocument();
  });

  it("uses password fields that password managers understand", async () => {
    mockApi(signedOut);
    renderApp("/login");
    expect(await screen.findByLabelText("E-Mail-Adresse")).toHaveAttribute(
      "autocomplete",
      "username",
    );
    expect(screen.getByLabelText("Passwort")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Passwort")).toHaveAttribute("autocomplete", "current-password");
  });

  it("does not lock the button of an empty form: a click says at the fields what is missing (V1)", async () => {
    const user = userEvent.setup();
    const { calls } = mockApi(signedOut);
    renderApp("/login");
    const submit = await screen.findByRole("button", { name: "Anmelden" });
    expect(submit).toBeEnabled();

    await user.click(submit);
    const email = screen.getByLabelText("E-Mail-Adresse");
    expect(email).toBeInvalid();
    expect(email).toHaveAccessibleDescription("Bitte gib eine E-Mail-Adresse ein.");
    expect(email).toHaveFocus();
    expect(screen.getByLabelText("Passwort")).toHaveAccessibleDescription(
      "Bitte gib das Passwort ein.",
    );
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    // The message goes as soon as the field is filled.
    await user.type(email, "anna@firma.example");
    expect(email).toBeValid();
  });

  it("skips the sign-in page for signed-in users", async () => {
    renderApp("/login");
    expect(await screen.findByRole("heading", { level: 1, name: "Mein Tag" })).toBeInTheDocument();
  });

  it("says so when the server cannot be reached", async () => {
    mockApi({ handler: () => ({ status: 500, body: {} }) });
    renderApp("/my-day");
    expect(await screen.findByRole("alert")).toHaveTextContent("Der Server ist nicht erreichbar.");
  });
});

describe("signing out (D5)", () => {
  it("signs this browser off at its push service first, then at the server", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    // Only a browser that may show notifications can be signed up.
    vi.stubGlobal("Notification", { permission: "granted" });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: () =>
          Promise.resolve({
            pushManager: {
              getSubscription: () =>
                Promise.resolve({
                  unsubscribe: () => {
                    order.push("push service");
                    return Promise.resolve(true);
                  },
                }),
            },
          }),
      },
    });
    try {
      mockApi({
        handler: (call) => {
          if (call.path === "/auth/logout") order.push("server");
          return undefined;
        },
      });
      renderApp("/my-day");
      await screen.findByRole("heading", { level: 1, name: "Mein Tag" });
      await signOut(user);
      await screen.findByRole("heading", { level: 1, name: "Anmelden" });
      expect(order).toEqual(["push service", "server"]);
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });
});

describe("temporary password (SPEC 4.8)", () => {
  const temporary = { ...TEST_USER, mustChangePassword: true };

  // After a reload the page does not know the temporary password any more: it asks for it.
  it("forces the password change before anything else", async () => {
    const user = userEvent.setup();
    const api = mockApi({
      me: temporary,
      handler: (call) => {
        if (call.path === "/auth/password") {
          api.setMe(TEST_USER);
          return { body: TEST_USER };
        }
        return undefined;
      },
    });
    const { router } = renderApp("/settings/appearance");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Passwort ändern" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Hauptmenü" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Vorläufiges Passwort"), "vorlaeufig-12345");
    await user.type(screen.getByLabelText("Neues Passwort"), "mein-eigenes-passwort");
    await user.type(screen.getByLabelText("Neues Passwort wiederholen"), "mein-eigenes-passwort");
    await user.click(screen.getByRole("button", { name: "Passwort speichern" }));

    // Back to the page asked for (needed for a share waiting on /share, H3).
    await waitFor(() => {
      expect(screen.queryByRole("heading", { level: 1, name: "Passwort ändern" })).toBeNull();
    });
    expect(router.state.location.pathname).toBe("/settings/appearance");
    expect(api.calls).toContainEqual({
      method: "POST",
      path: "/auth/password",
      body: { currentPassword: "vorlaeufig-12345", newPassword: "mein-eigenes-passwort" },
    });
  });

  // V14: the page of the first sign-in does not ask again for what was typed a step before.
  describe("right after signing in with the temporary password", () => {
    const TEMPORARY = "vorlaeufig-12345";
    /** Everything the browser keeps beyond the page: the password must never be in there. */
    const stored = () =>
      JSON.stringify([
        Object.entries(window.localStorage),
        Object.entries(window.sessionStorage),
        document.cookie,
      ]);
    const signIn = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(await screen.findByLabelText("E-Mail-Adresse"), "nora@example.com");
      await user.type(screen.getByLabelText("Passwort"), TEMPORARY);
      await user.click(screen.getByRole("button", { name: "Anmelden" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Passwort ändern" }),
      ).toBeInTheDocument();
    };

    it("asks only for the new password, twice, and sends the temporary one along", async () => {
      const user = userEvent.setup();
      const api = mockApi({
        ...signedOut,
        handler: (call) => {
          if (call.path === "/auth/login") {
            api.setMe(temporary);
            return { body: temporary };
          }
          if (call.path === "/auth/password") {
            api.setMe(TEST_USER);
            return { body: TEST_USER };
          }
          return undefined;
        },
      });
      renderApp("/login");
      await signIn(user);
      // Two fields, not three.
      expect(screen.queryByLabelText("Vorläufiges Passwort")).not.toBeInTheDocument();
      expect(stored()).not.toContain(TEMPORARY);
      await user.type(screen.getByLabelText("Neues Passwort"), "mein-eigenes-passwort");
      await user.type(screen.getByLabelText("Neues Passwort wiederholen"), "mein-eigenes-passwort");
      await user.click(screen.getByRole("button", { name: "Passwort speichern" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Mein Tag" }),
      ).toBeInTheDocument();
      expect(api.calls).toContainEqual({
        method: "POST",
        path: "/auth/password",
        body: { currentPassword: TEMPORARY, newPassword: "mein-eigenes-passwort" },
      });
      expect(stored()).not.toContain(TEMPORARY);
      expect(stored()).not.toContain("mein-eigenes-passwort");
    });

    it("shows the field after all when the server does not take what the page remembered", async () => {
      const user = userEvent.setup();
      const api = mockApi({
        ...signedOut,
        handler: (call) => {
          if (call.path === "/auth/login") {
            api.setMe(temporary);
            return { body: temporary };
          }
          return call.path === "/auth/password"
            ? { status: 400, body: { statusCode: 400, code: "WRONG_PASSWORD" } }
            : undefined;
        },
      });
      renderApp("/login");
      await signIn(user);
      await user.type(screen.getByLabelText("Neues Passwort"), "mein-eigenes-passwort");
      await user.type(screen.getByLabelText("Neues Passwort wiederholen"), "mein-eigenes-passwort");
      await user.click(screen.getByRole("button", { name: "Passwort speichern" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Das aktuelle Passwort ist falsch.",
      );
      // From here on it is asked for, empty; what was typed for the new one stays.
      expect(await screen.findByLabelText("Vorläufiges Passwort")).toHaveValue("");
      expect(screen.getByLabelText("Neues Passwort")).toHaveValue("mein-eigenes-passwort");
    });

    it("uses a held password only for the account it belongs to (review of step 4)", async () => {
      const user = userEvent.setup();
      // Somebody else's password is held: typed on this page a moment ago, for another account.
      holdSignInPassword("fremdes-passwort-123", "andere@example.com");
      mockApi({ me: { ...temporary, email: "nora@example.com" } });
      renderApp("/change-password");
      // Not this account's: the field asks for it.
      expect(await screen.findByLabelText("Vorläufiges Passwort")).toHaveValue("");
      await user.type(screen.getByLabelText("Vorläufiges Passwort"), "x");
    });

    it("forgets the held password when the session ends without „Abmelden“ (review of step 4)", async () => {
      holdSignInPassword(TEMPORARY, "nora@example.com");
      // The session is gone: the server answers "nobody signed in".
      mockApi({ me: null });
      renderApp("/change-password");
      await screen.findByRole("heading", { level: 1, name: "Anmelden" });
      expect(heldSignInPassword("nora@example.com")).toBeNull();
    });

    it("leaves nothing of a sign-in in the page's memory of requests after signing out (review of step 4)", async () => {
      const user = userEvent.setup();
      const api = mockApi({
        ...signedOut,
        handler: (call) => {
          if (call.path === "/auth/login") {
            api.setMe(TEST_USER);
            return { body: TEST_USER };
          }
          return undefined;
        },
      });
      const { queryClient } = renderApp("/login");
      await user.type(await screen.findByLabelText("E-Mail-Adresse"), "anna@example.com");
      await user.type(screen.getByLabelText("Passwort"), "ein-langes-passwort");
      await user.click(screen.getByRole("button", { name: "Anmelden" }));
      await screen.findByRole("heading", { level: 1, name: "Mein Tag" });
      await signOut(user);
      await screen.findByRole("heading", { level: 1, name: "Anmelden" });
      expect(
        JSON.stringify(
          queryClient
            .getMutationCache()
            .getAll()
            .map((entry) => entry.state),
        ),
      ).not.toContain("ein-langes-passwort");
    });

    it("forgets a password that needs no change at once, and the temporary one when signing out", async () => {
      const user = userEvent.setup();
      let answer = TEST_USER;
      const api = mockApi({
        ...signedOut,
        handler: (call) => {
          if (call.path === "/auth/login") {
            api.setMe(answer);
            return { body: answer };
          }
          return undefined;
        },
      });
      renderApp("/login");
      // An ordinary sign-in: nothing is kept.
      await user.type(await screen.findByLabelText("E-Mail-Adresse"), "anna@example.com");
      await user.type(screen.getByLabelText("Passwort"), "ein-langes-passwort");
      await user.click(screen.getByRole("button", { name: "Anmelden" }));
      await screen.findByRole("heading", { level: 1, name: "Mein Tag" });
      expect(heldSignInPassword("anna@example.com")).toBeNull();
      // Signed out and in again with a temporary password: kept for the one step, and
      // dropped when the user leaves instead of choosing a new one.
      await signOut(user);
      answer = temporary;
      await signIn(user);
      // Kept for the account the server signed in, whatever was typed into the address field.
      expect(heldSignInPassword("anna@example.com")).toBe(TEMPORARY);
      await signOut(user);
      await screen.findByRole("heading", { level: 1, name: "Anmelden" });
      expect(heldSignInPassword("anna@example.com")).toBeNull();
    });
  });

  it("checks length and repetition before sending anything", async () => {
    const user = userEvent.setup();
    const api = mockApi({ me: temporary });
    renderApp("/change-password");

    await user.type(await screen.findByLabelText("Vorläufiges Passwort"), "vorlaeufig-12345");
    await user.type(screen.getByLabelText("Neues Passwort"), "zu-kurz");
    await user.type(screen.getByLabelText("Neues Passwort wiederholen"), "zu-kurz");
    await user.click(screen.getByRole("button", { name: "Passwort speichern" }));
    expect(screen.getByLabelText("Neues Passwort")).toBeInvalid();
    expect(screen.getByText("Das Passwort braucht mindestens 12 Zeichen.")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Neues Passwort"));
    await user.type(screen.getByLabelText("Neues Passwort"), "mein-eigenes-passwort");
    await user.click(screen.getByRole("button", { name: "Passwort speichern" }));
    expect(screen.getByText("Die beiden Eingaben stimmen nicht überein.")).toBeInTheDocument();
    expect(api.calls.some((call) => call.path === "/auth/password")).toBe(false);
  });

  it("shows the reason when the server refuses the change", async () => {
    const user = userEvent.setup();
    mockApi({
      me: temporary,
      handler: (call) =>
        call.path === "/auth/password"
          ? { status: 400, body: { statusCode: 400, code: "WRONG_PASSWORD" } }
          : undefined,
    });
    renderApp("/change-password");
    await user.type(await screen.findByLabelText("Vorläufiges Passwort"), "falsch-falsch-falsch");
    await user.type(screen.getByLabelText("Neues Passwort"), "mein-eigenes-passwort");
    await user.type(screen.getByLabelText("Neues Passwort wiederholen"), "mein-eigenes-passwort");
    await user.click(screen.getByRole("button", { name: "Passwort speichern" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Das aktuelle Passwort ist falsch.");
  });

  it("offers the way out and does not show the page to users without a temporary password", async () => {
    renderApp("/change-password");
    expect(await screen.findByRole("heading", { level: 1, name: "Mein Tag" })).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// A share from another app (H3, plan step 15): the service worker keeps it
// in a cache, the page /share?id=… makes a proposal of it in „Neue Aufgabe“.

const ID = "018f0000-0000-7000-8000-000000000601";

/** A stand-in for the cache of the service worker, holding one entry. */
function shareCache(entry: unknown) {
  const store = new Map<string, Response>();
  if (entry !== undefined) store.set(`/share-entry/${ID}`, new Response(JSON.stringify(entry)));
  const cache = {
    match: (key: string) => Promise.resolve(store.get(key)?.clone()),
    delete: (key: string) => Promise.resolve(store.delete(key)),
  };
  vi.stubGlobal("caches", {
    open: () => Promise.resolve(cache),
    delete: () => Promise.resolve(true),
  });
  return store;
}

function shareApi() {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "POST" && call.path === `/projects/${TEST_INBOX.id}/tasks`) {
        return { status: 201, body: { id: "x", title: (call.body as { title: string }).title } };
      }
      return undefined;
    },
  });
}
const created = (calls: readonly MockCall[]) =>
  calls.filter((call) => call.method === "POST" && call.path.endsWith("/tasks"));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a share from another app (H3)", () => {
  it("proposes a task with the title and the rest as description, made only on „Anlegen“", async () => {
    const store = shareCache({
      title: "Ein Artikel",
      text: "Lesenswert\nfür das Team",
      url: "https://example.com/a",
      at: Date.now(),
    });
    const user = userEvent.setup();
    const { calls } = shareApi();
    const { router } = renderApp(`/share?id=${ID}`);
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    expect(within(dialog).getByRole("textbox", { name: "Titel der neuen Aufgabe" })).toHaveValue(
      "Ein Artikel",
    );
    expect(within(dialog).getByRole("group", { name: "Beschreibung" })).toHaveTextContent(
      "Lesenswert für das Team https://example.com/a",
    );
    expect(within(dialog).getByRole("switch", { name: "Angaben erkennen" })).not.toBeChecked();
    expect(created(calls)).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/inbox");
    });
    expect(created(calls).map((call) => call.body)).toEqual([
      {
        title: "Ein Artikel",
        description: "Lesenswert\nfür das Team\n\nhttps://example.com/a",
      },
    ]);
    expect(store.size).toBe(0);
  });

  it("reads no project and no person from shared text, and day and priority only when asked", async () => {
    shareCache({ title: "Bericht #Kunden-Onboarding @Anna morgen !hoch", at: Date.now() });
    const user = userEvent.setup();
    const { calls } = shareApi();
    renderApp(`/share?id=${ID}`);
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(created(calls)).toHaveLength(1);
    });
    expect(created(calls)[0]?.body).toEqual({
      title: "Bericht #Kunden-Onboarding @Anna morgen !hoch",
    });
  });

  it("takes day and priority with „Angaben erkennen“, still no person", async () => {
    shareCache({ title: "Bericht @Anna morgen !hoch", at: Date.now() });
    const user = userEvent.setup();
    const { calls } = shareApi();
    renderApp(`/share?id=${ID}`);
    const dialog = await screen.findByRole("dialog", { name: "Neue Aufgabe" });
    await user.click(within(dialog).getByRole("switch", { name: "Angaben erkennen" }));
    await user.click(within(dialog).getByRole("button", { name: "Anlegen" }));
    await waitFor(() => {
      expect(created(calls)).toHaveLength(1);
    });
    const body = created(calls)[0]?.body as {
      title: string;
      priority?: string;
      due?: { date: string } | null;
      assigneeIds?: string[];
    };
    expect(body.title).toBe("Bericht @Anna");
    expect(body.priority).toBe("HIGH");
    expect(body.due?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.assigneeIds).toBeUndefined();
  });

  it("drops a share older than a day, though nothing was shared since", async () => {
    const store = shareCache({ title: "Von gestern", at: Date.now() - 24 * 60 * 60 * 1000 - 1 });
    shareApi();
    renderApp(`/share?id=${ID}`);
    expect(await screen.findByRole("heading", { name: "Nichts zum Übernehmen" })).toBeVisible();
    expect(screen.queryByText("Von gestern")).toBeNull();
    expect(store.size).toBe(0);
  });

  it("says so when there is nothing, or what is there does not pass the check", async () => {
    shareCache({ url: "javascript:alert(1)", at: Date.now() });
    shareApi();
    const { unmount } = renderApp(`/share?id=${ID}`);
    expect(await screen.findByRole("heading", { name: "Nichts zum Übernehmen" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Zu „Meine Aufgaben“" })).toHaveAttribute(
      "href",
      "/inbox",
    );
    unmount();

    shareCache(undefined);
    shareApi();
    renderApp("/share");
    expect(await screen.findByRole("heading", { name: "Nichts zum Übernehmen" })).toBeVisible();
  });
});

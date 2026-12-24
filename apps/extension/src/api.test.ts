import { describe, expect, it } from "vitest";

import {
  chosenTarget,
  type Failure,
  failureOf,
  failureText,
  type Fetch,
  HakerlError,
  type Place,
  places,
  placesOf,
  saveTask,
  whoAmI,
} from "./api.ts";
import { TEXTS } from "./texts.ts";

// The calls of the extension to Hakerl (F7): always the token, never a cookie; the inbox as
// from a phone, a list or project by its tasks route; and every failure in words.

const settings = {
  base: "https://hakerl.example.at",
  token: "hk_test_geheim",
  name: "Anna Kern",
  email: "anna@example.at",
};
const PROJECT = "a7c0b1d2-0000-4000-8000-000000000001";
const TASK = "b8d1c2e3-0000-4000-8000-000000000002";

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function fakeFetch(answer: (call: Call) => Response | Promise<Response>): {
  fetcher: Fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    fetcher: (url, init) => {
      const call = { url, init };
      calls.push(call);
      return Promise.resolve(answer(call));
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("the calls to Hakerl", () => {
  it("asks with the token and without cookies who the token belongs to", async () => {
    const { fetcher, calls } = fakeFetch(() =>
      json(200, { id: "u1", name: "Anna Kern", email: "anna@example.at", role: "MEMBER" }),
    );
    expect(await whoAmI(fetcher, settings.base, settings.token)).toEqual({
      name: "Anna Kern",
      email: "anna@example.at",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://hakerl.example.at/api/auth/me");
    expect(calls[0]?.init).toMatchObject({
      method: "GET",
      credentials: "omit",
      headers: { Authorization: "Bearer hk_test_geheim", Accept: "application/json" },
    });
    expect(calls[0]?.init.body).toBeUndefined();
  });

  it("saves into the inbox as a phone shares", async () => {
    const { fetcher, calls } = fakeFetch(() => json(201, { id: TASK }));
    const saved = await saveTask(fetcher, settings, "inbox", {
      title: "Router-Angebot",
      note: "bis Freitag",
      url: "https://shop.example.com/router",
    });
    expect(saved).toEqual({ id: TASK, link: `https://hakerl.example.at/tasks/${TASK}` });
    expect(calls[0]?.url).toBe("https://hakerl.example.at/api/inbox/tasks");
    expect(calls[0]?.init).toMatchObject({
      method: "POST",
      credentials: "omit",
      headers: { Authorization: "Bearer hk_test_geheim", "Content-Type": "application/json" },
    });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      title: "Router-Angebot",
      text: "bis Freitag",
      url: "https://shop.example.com/router",
      parse: false,
    });
  });

  it("saves into a list or project with title and description", async () => {
    const { fetcher, calls } = fakeFetch(() => json(201, { id: TASK }));
    await saveTask(
      fetcher,
      settings,
      { projectId: PROJECT },
      { title: "Router-Angebot", note: "", url: "https://shop.example.com/router" },
    );
    expect(calls[0]?.url).toBe(`https://hakerl.example.at/api/projects/${PROJECT}/tasks`);
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      title: "Router-Angebot",
      description: "https://shop.example.com/router",
    });
  });

  it("offers the lists and projects with „Bearbeiten“, lists first, each by name", () => {
    const owner = { archivedAt: null };
    expect(
      placesOf(
        [
          { id: "i", name: "Eingang", kind: "INBOX", role: "OWNER", ...owner },
          { id: "p2", name: "Zahlen", kind: "PROJECT", role: "EDIT", ...owner },
          { id: "l1", name: "einkauf", kind: "LIST", role: "OWNER", ...owner },
          { id: "p1", name: "Ärzte", kind: "PROJECT", role: "OWNER", ...owner },
          { id: "r", name: "Nur lesen", kind: "PROJECT", role: "READ", ...owner },
          { id: "a", name: "Alt", kind: "LIST", role: "OWNER", archivedAt: "2026-01-01T00:00:00Z" },
          { id: "l2", name: "Büro", kind: "LIST", role: "EDIT", ...owner },
        ],
        "de",
      ),
    ).toEqual([
      { id: "l2", name: "Büro", kind: "LIST" },
      { id: "l1", name: "einkauf", kind: "LIST" },
      { id: "p1", name: "Ärzte", kind: "PROJECT" },
      { id: "p2", name: "Zahlen", kind: "PROJECT" },
    ]);
  });

  it("loads the places with the token", async () => {
    const { fetcher, calls } = fakeFetch(() =>
      json(200, [{ id: PROJECT, name: "Büro", kind: "LIST", role: "OWNER", archivedAt: null }]),
    );
    expect(await places(fetcher, settings, "de")).toEqual([
      { id: PROJECT, name: "Büro", kind: "LIST" },
    ]);
    expect(calls[0]?.url).toBe("https://hakerl.example.at/api/projects");
  });

  it("chooses the last place while it is still there, else the inbox", () => {
    const available: Place[] = [{ id: PROJECT, name: "Büro", kind: "LIST" }];
    expect(chosenTarget({ projectId: PROJECT }, available)).toEqual({ projectId: PROJECT });
    expect(chosenTarget({ projectId: "weg" }, available)).toBe("inbox");
    expect(chosenTarget("inbox", available)).toBe("inbox");
  });
});

describe("failures in words", () => {
  async function failure(response: Response | Error, toProject = false): Promise<HakerlError> {
    const fetcher: Fetch = () =>
      response instanceof Error ? Promise.reject(response) : Promise.resolve(response);
    try {
      await saveTask(fetcher, settings, toProject ? { projectId: PROJECT } : "inbox", {
        title: "x",
        note: "",
        url: "",
      });
    } catch (error) {
      if (error instanceof HakerlError) return error;
      throw error;
    }
    throw new Error("no failure");
  }

  it.each([
    [json(401, { code: "UNAUTHENTICATED" }), false, "token", 401],
    [json(403, { code: "TOKEN_READ_ONLY" }), false, "readOnly", 403],
    [json(403, { code: "TOKEN_NEEDS_HTTPS" }), false, "https", 403],
    [json(403, { code: "PASSWORD_CHANGE_REQUIRED" }), false, "account", 403],
    [json(403, { code: "TWO_FACTOR_SETUP_REQUIRED" }), false, "account", 403],
    [json(429, { code: "API_RATE_LIMITED" }), false, "rateLimited", 429],
    [json(403, { code: "FORBIDDEN" }), true, "target", 403],
    [json(404, { code: "NOT_FOUND" }), true, "target", 404],
    [json(404, {}), false, "notHakerl", 404],
    [json(500, {}), false, "server", 500],
    [new Response("<html>", { status: 502 }), false, "server", 502],
  ] as const)("%#: %s", async (response, toProject, expected: Failure, status) => {
    const error = await failure(response.clone(), toProject);
    expect(error.failure).toBe(expected);
    expect(error.status).toBe(status);
  });

  it("names no connection when the network fails", async () => {
    const error = await failure(new TypeError("Failed to fetch"));
    expect(error).toMatchObject({ failure: "offline", status: null });
  });

  it("knows another server by an answer that is not Hakerl's", async () => {
    const page = new Response("<!doctype html>", { status: 200 });
    expect(await failure(page)).toMatchObject({ failure: "notHakerl" });
    const { fetcher } = fakeFetch(() => json(200, { hello: "world" }));
    await expect(whoAmI(fetcher, settings.base, "t")).rejects.toMatchObject({
      failure: "notHakerl",
    });
  });

  it("has a text in both languages for every failure", () => {
    const failures: Failure[] = [
      "token",
      "readOnly",
      "https",
      "account",
      "rateLimited",
      "offline",
      "target",
      "notHakerl",
      "server",
    ];
    for (const each of failures) {
      expect(TEXTS.de[failureText(each)]).not.toBe("");
      expect(TEXTS.en[failureText(each)]).not.toBe("");
    }
    expect(failureOf(403, null, false)).toBe("server");
    expect(failureOf(403, null, true)).toBe("target");
  });
});

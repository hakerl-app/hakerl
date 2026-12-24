import type { Settings, Target } from "./settings.ts";
import { type PageDraft, shareFromPage, taskFromPage } from "./task.ts";
import type { TextKey } from "./texts.ts";

/**
 * The calls of the extension to Hakerl (F7), all with the access token and without cookies.
 * The server needs no new endpoint: who the token belongs to (GET /api/auth/me), the lists and
 * projects (GET /api/projects), and a task in the inbox (POST /api/inbox/tasks, as from a
 * phone) or in a list or project (POST /api/projects/:projectId/tasks). A request with a token
 * needs no protection against CSRF; the host permission makes CORS unnecessary.
 */

/** Why a call did not work, in the words of the extension. */
export type Failure =
  | "token"
  | "readOnly"
  | "https"
  | "account"
  | "rateLimited"
  | "offline"
  | "target"
  | "notHakerl"
  | "server";

export class HakerlError extends Error {
  readonly failure: Failure;
  readonly status: number | null;

  constructor(failure: Failure, status: number | null) {
    super(`Hakerl: ${failure}${status === null ? "" : ` (${String(status)})`}`);
    this.name = "HakerlError";
    this.failure = failure;
    this.status = status;
  }
}

/** The text that says what went wrong. */
export function failureText(failure: Failure): TextKey {
  const keys: Record<Failure, TextKey> = {
    token: "errorToken",
    readOnly: "errorReadOnly",
    https: "errorHttps",
    account: "errorAccount",
    rateLimited: "errorRateLimited",
    offline: "errorOffline",
    target: "errorTarget",
    notHakerl: "errorNotHakerl",
    server: "errorServer",
  };
  return keys[failure];
}

/** The failure behind an answer that is not OK, from its status and the code in its body. */
export function failureOf(status: number, code: string | null, toProject: boolean): Failure {
  if (status === 401) return "token";
  if (status === 429) return "rateLimited";
  if (status === 403) {
    if (code === "TOKEN_READ_ONLY") return "readOnly";
    if (code === "TOKEN_NEEDS_HTTPS") return "https";
    if (code === "PASSWORD_CHANGE_REQUIRED" || code === "TWO_FACTOR_SETUP_REQUIRED") {
      return "account";
    }
    if (toProject) return "target";
  }
  if (status === 404) return toProject ? "target" : "notHakerl";
  return "server";
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** `fetch` of the browser, as the calls take it. */
export function browserFetch(input: string, init: RequestInit): Promise<Response> {
  return fetch(input, init);
}

async function codeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as unknown;
    if (typeof body === "object" && body !== null && "code" in body) {
      return typeof body.code === "string" ? body.code : null;
    }
  } catch {
    // Not JSON: no code.
  }
  return null;
}

async function call<T>(
  fetcher: Fetch,
  base: string,
  token: string,
  path: string,
  options: { readonly body?: unknown; readonly toProject?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetcher(`${base}${path}`, {
      method: options.body === undefined ? "GET" : "POST",
      credentials: "omit",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new HakerlError("offline", null);
  }
  if (!response.ok) {
    const code = await codeOf(response);
    throw new HakerlError(
      failureOf(response.status, code, options.toProject ?? false),
      response.status,
    );
  }
  try {
    return (await response.json()) as T;
  } catch {
    // An answer that is not JSON: another server at this address.
    throw new HakerlError("notHakerl", response.status);
  }
}

/** Who the token belongs to. */
export interface Me {
  readonly name: string;
  readonly email: string;
}

export async function whoAmI(fetcher: Fetch, base: string, token: string): Promise<Me> {
  const me = await call<Partial<Me>>(fetcher, base, token, "/api/auth/me");
  if (typeof me.name !== "string" || typeof me.email !== "string") {
    throw new HakerlError("notHakerl", 200);
  }
  return { name: me.name, email: me.email };
}

/** A list or project the user may create tasks in. */
export interface Place {
  readonly id: string;
  readonly name: string;
  readonly kind: "LIST" | "PROJECT";
}

interface ProjectEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly role: string;
  readonly archivedAt: string | null;
}

/**
 * The lists and projects with "Bearbeiten" or as owner, not archived, without the inbox
 * (it has its own entry), lists first, each by name.
 */
export function placesOf(projects: readonly ProjectEntry[], locale: string): Place[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return projects
    .filter(
      (project): project is ProjectEntry & { kind: "LIST" | "PROJECT" } =>
        (project.kind === "LIST" || project.kind === "PROJECT") &&
        project.role !== "READ" &&
        project.archivedAt === null,
    )
    .map(({ id, name, kind }) => ({ id, name, kind }))
    .sort((a, b) =>
      a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === "LIST" ? -1 : 1,
    );
}

export async function places(fetcher: Fetch, settings: Settings, locale: string): Promise<Place[]> {
  const projects = await call<ProjectEntry[]>(
    fetcher,
    settings.base,
    settings.token,
    "/api/projects",
  );
  return placesOf(projects, locale);
}

/** The place that is chosen first: the last one, while it is still there; else the inbox. */
export function chosenTarget(last: Target, available: readonly Place[]): Target {
  return last !== "inbox" && available.some((place) => place.id === last.projectId)
    ? last
    : "inbox";
}

/** The new task, with the address to open it in Hakerl. */
export interface Saved {
  readonly id: string;
  readonly link: string;
}

export async function saveTask(
  fetcher: Fetch,
  settings: Settings,
  target: Target,
  draft: PageDraft,
): Promise<Saved> {
  const created =
    target === "inbox"
      ? await call<{ id: string }>(fetcher, settings.base, settings.token, "/api/inbox/tasks", {
          body: shareFromPage(draft),
        })
      : await call<{ id: string }>(
          fetcher,
          settings.base,
          settings.token,
          `/api/projects/${encodeURIComponent(target.projectId)}/tasks`,
          { body: taskFromPage(draft), toProject: true },
        );
  return { id: created.id, link: `${settings.base}/tasks/${encodeURIComponent(created.id)}` };
}

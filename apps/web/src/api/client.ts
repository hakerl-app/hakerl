import { type ApiErrorCode, CSRF_HEADER, TAB_HEADER } from "@hakerl/shared";

/** A failed API call. `code` is stable and drives the translated message. */
export class ApiRequestError extends Error {
  readonly status: number;
  /**
   * Code from the API, NETWORK when no answer arrived, OFFLINE for what this device cannot do
   * or show without a connection (H2), UNKNOWN for anything else.
   */
  readonly code: ApiErrorCode | "NETWORK" | "OFFLINE" | "RATE_LIMITED" | "UNKNOWN";
  /** Extra fields of the error body, e.g. retryAfterSeconds. */
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    status: number,
    code: ApiRequestError["code"],
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Sends a request below /api and reads the answer; failures become ApiRequestError. */
async function send<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { credentials: "same-origin", ...init });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError(0, "NETWORK", "The server cannot be reached");
  }

  if (response.status === 204) return undefined as T;
  const payload: unknown = await response.json().catch(() => undefined);
  if (response.ok) return payload as T;
  throw failureOf(response, payload);
}

/** The error behind an answer that is no success, with the code the API gave. */
export function failureOf(response: Response, payload: unknown): ApiRequestError {
  const body = isRecord(payload) ? payload : {};
  const code =
    typeof body["code"] === "string"
      ? (body["code"] as ApiErrorCode)
      : response.status === 429
        ? "RATE_LIMITED"
        : // The web server in front of the API refuses oversized uploads without a JSON body.
          response.status === 413
          ? "FILE_TOO_LARGE"
          : "UNKNOWN";
  const message = typeof body["message"] === "string" ? body["message"] : response.statusText;
  return new ApiRequestError(response.status, code, message, body);
}

/**
 * The id of this browser tab, new on every page load (D6). Every request names it, and a live
 * event names the tab its change came from: the tab skips loading its own change once more.
 * Random values from getRandomValues, which also exists on a plain http address.
 */
export const TAB_ID = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

/** Stands between the app and the server while "Offline-Nutzung" is on (H2). */
export interface ApiLayer {
  call: <T>(path: string, options: RequestOptions, run: typeof request) => Promise<T>;
}
let layer: ApiLayer | null = null;
export function setApiLayer(next: ApiLayer | null): void {
  layer = next;
}

/**
 * Calls the Hakerl API (same origin, below /api). Sends the session cookie, JSON bodies and,
 * for state-changing requests, the header the API demands as CSRF protection.
 */
export function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return layer ? layer.call<T>(path, options, request) : request<T>(path, options);
}

/** The same without the layer: always asks the server. */
export function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json", [TAB_HEADER]: TAB_ID };
  if (method !== "GET") headers[CSRF_HEADER] = "1";
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return send<T>(path, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/**
 * Uploads a file: the request body is the file itself. The content type is fixed on purpose,
 * so that the API never mistakes a file (e.g. a .json file) for a JSON request.
 */
export function uploadFile<T>(
  path: string,
  file: Blob,
  method: "POST" | "PUT" = "POST",
): Promise<T> {
  return send<T>(path, {
    method,
    headers: {
      Accept: "application/json",
      [CSRF_HEADER]: "1",
      [TAB_HEADER]: TAB_ID,
      "Content-Type": "application/octet-stream",
    },
    body: file,
  });
}

import { Injectable, type PipeTransform, StandardSchemaValidationPipe } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { WsAdapter } from "@nestjs/platform-ws";
import helmet from "helmet";

import { ApiError } from "./common/api-error.js";
import { ENV } from "./config/config.module.js";
import { rememberTab } from "./live/live-origin.js";
import type { Env } from "./config/env.js";

/** Longest a single request may take, upload included: one hour, as nginx allows. */
export const REQUEST_TIMEOUT_MS = 60 * 60 * 1000;

function hasNul(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (Array.isArray(value)) return value.some(hasNul);
  if (typeof value === "object" && value !== null) return Object.values(value).some(hasNul);
  return false;
}

/**
 * Refuses text with NUL characters anywhere in a request. PostgreSQL cannot store them, so
 * without this check such a request would end in a server error instead of "invalid input".
 */
@Injectable()
class NoNulCharactersPipe implements PipeTransform {
  transform(value: unknown): unknown {
    if (hasNul(value)) {
      throw new ApiError(400, "INVALID_INPUT", "Text must not contain NUL characters");
    }
    return value;
  }
}

/** HTTP behaviour that must be identical in production and in HTTP tests. Process-level setup stays in main.ts. */
export function configureApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);
  app.setGlobalPrefix("api");
  // nginx terminates the client connection; without this req.ip, req.protocol and secure cookies are wrong.
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
  app.disable("x-powered-by");
  app.use(helmet());
  // Room for a note of the greatest length (C19); the default of 100 kB is less than that.
  app.useBodyParser("json", { limit: "250kb" });
  // The browser tab of the request, for the origin of live events (D6).
  app.use(rememberTab);
  // Request bodies are validated against the zod schema given in @Body({ schema }).
  app.useGlobalPipes(new NoNulCharactersPipe(), new StandardSchemaValidationPipe());
  // The live connection (D6) is a plain WebSocket on the same server, at /api/live.
  app.useWebSocketAdapter(new WsAdapter(app));
  // Node ends a request after five minutes by default, body included. A large file over a
  // slow line takes longer; nginx in front ends connections that stall.
  app.getHttpServer().requestTimeout = REQUEST_TIMEOUT_MS;
}

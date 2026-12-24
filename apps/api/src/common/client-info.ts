import type { Request } from "express";

/** Where a request came from: kept with sessions and in the audit log (I5). */
export interface ClientInfo {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

/** The address and browser of a request. */
export function clientOf(request: Request): ClientInfo {
  return { ip: request.ip, userAgent: request.get("user-agent") };
}

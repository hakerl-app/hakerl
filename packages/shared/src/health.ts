/** Response body of GET /api/health. */
export type HealthStatus = "ok" | "error";

export interface HealthReport {
  readonly status: HealthStatus;
  /** One entry per check, e.g. { database: "ok" }. Reasons are never exposed. */
  readonly checks: Readonly<Record<string, HealthStatus>>;
}

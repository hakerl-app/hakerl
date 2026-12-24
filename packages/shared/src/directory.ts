import { z } from "zod";

/** A user as every signed-in user may see it: for sharing, assigning and mentions. */
export interface UserSummary {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
}

/** A team with its members (D1). */
export interface TeamInfo {
  readonly id: string;
  readonly name: string;
  readonly members: readonly UserSummary[];
}

const teamNameSchema = z.string().trim().min(1).max(80);

/** Body of POST /api/teams. */
export const createTeamRequestSchema = z.strictObject({
  name: teamNameSchema,
  memberIds: z.array(z.uuid()).max(500).default([]),
});
export type CreateTeamRequest = z.infer<typeof createTeamRequestSchema>;

/** Body of PATCH /api/teams/:id. `memberIds` replaces the whole member list. */
export const updateTeamRequestSchema = z.strictObject({
  name: teamNameSchema.optional(),
  memberIds: z.array(z.uuid()).max(500).optional(),
});
export type UpdateTeamRequest = z.infer<typeof updateTeamRequestSchema>;

export const CUSTOMER_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

/** Entry of the customer list (C16). */
export interface CustomerInfo {
  readonly id: string;
  readonly name: string;
  /** Short code, e.g. "ACME". */
  readonly code: string;
  readonly status: CustomerStatus;
}

const customerNameSchema = z.string().trim().min(1).max(120);
const customerCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(
    z.string().regex(/^[A-Z0-9ÄÖÜ][A-Z0-9ÄÖÜ._-]{0,15}$/, {
      error: "1 to 16 letters, digits, dots or dashes",
    }),
  );

/** Body of POST /api/customers. */
export const createCustomerRequestSchema = z.strictObject({
  name: customerNameSchema,
  code: customerCodeSchema,
});
export type CreateCustomerRequest = z.infer<typeof createCustomerRequestSchema>;

/** Body of PATCH /api/customers/:id. Archiving is a status change; customers are never deleted. */
export const updateCustomerRequestSchema = z.strictObject({
  name: customerNameSchema.optional(),
  code: customerCodeSchema.optional(),
  status: z.enum(CUSTOMER_STATUSES).optional(),
});
export type UpdateCustomerRequest = z.infer<typeof updateCustomerRequestSchema>;

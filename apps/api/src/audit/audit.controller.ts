import { type AuditPage, type AuditQuery, auditQuerySchema } from "@hakerl/shared";
import { Controller, Get, Query } from "@nestjs/common";

import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { AuditService } from "./audit.service.js";

/** The audit log (I5), for admins only. */
@Roles("ADMIN")
@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** Newest first; `before` continues a page, `kind` and `userId` narrow it. */
  @Get()
  list(
    @Auth() auth: AuthContext,
    @Query({ schema: auditQuerySchema }) query: AuditQuery,
  ): Promise<AuditPage> {
    return this.audit.list(auth.user.id, query);
  }
}

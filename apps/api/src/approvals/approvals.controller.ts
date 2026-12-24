import {
  type ApprovalInfo,
  type AskApprovalRequest,
  askApprovalSchema,
  type DecideApprovalRequest,
  decideApprovalSchema,
  type WaitingApproval,
} from "@hakerl/shared";
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { ApprovalsService } from "./approvals.service.js";

/** Approvals of tasks (D13). Access follows the task; see ApprovalsService. */
@Controller()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  /** The open requests that wait for the current user ("Mein Tag"). */
  @Get("approvals/waiting")
  waiting(@Auth() auth: AuthContext): Promise<WaitingApproval[]> {
    return this.approvals.waiting(auth.user.id);
  }

  @Get("tasks/:id/approvals")
  list(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<ApprovalInfo[]> {
    return this.approvals.list(auth.user.id, id);
  }

  @Post("tasks/:id/approvals")
  ask(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: askApprovalSchema }) body: AskApprovalRequest,
  ): Promise<ApprovalInfo[]> {
    return this.approvals.ask(auth.user.id, id, body);
  }

  @Post("approvals/:id/decision")
  @HttpCode(200)
  decide(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: decideApprovalSchema }) body: DecideApprovalRequest,
  ): Promise<ApprovalInfo[]> {
    return this.approvals.decide(auth.user.id, id, body);
  }

  @Post("approvals/:id/withdraw")
  @HttpCode(200)
  withdraw(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ApprovalInfo[]> {
    return this.approvals.withdraw(auth.user.id, id);
  }
}

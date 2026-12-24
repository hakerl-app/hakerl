import type { ApiErrorCode } from "@hakerl/shared";
import { HttpException } from "@nestjs/common";

/**
 * An HTTP error with a stable, machine-readable code. Body: { statusCode, code, message }.
 * The interface translates by code; the English message is for logs and API users.
 */
export class ApiError extends HttpException {
  constructor(status: number, code: ApiErrorCode, message: string, extra: object = {}) {
    super({ statusCode: status, code, message, ...extra }, status);
  }
}

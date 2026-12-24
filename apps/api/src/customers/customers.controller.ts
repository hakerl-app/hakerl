import {
  type CreateCustomerRequest,
  createCustomerRequestSchema,
  CUSTOMER_STATUSES,
  type CustomerInfo,
  type CustomerStatus,
  type UpdateCustomerRequest,
  updateCustomerRequestSchema,
} from "@hakerl/shared";
import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";

import { Roles } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { CustomersService } from "./customers.service.js";

function parseStatus(value: unknown): CustomerStatus | undefined {
  if (value === undefined) return undefined;
  const status = CUSTOMER_STATUSES.find((candidate) => candidate === value);
  if (!status) throw new ApiError(400, "INVALID_INPUT", "Unknown customer status");
  return status;
}

@Controller("customers")
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  /** Every signed-in user sees the list: it feeds the customer field of projects and tasks. */
  @Get()
  list(@Query("status") status?: string): Promise<CustomerInfo[]> {
    return this.customers.list(parseStatus(status));
  }

  @Roles("ADMIN")
  @Post()
  create(
    @Body({ schema: createCustomerRequestSchema }) body: CreateCustomerRequest,
  ): Promise<CustomerInfo> {
    return this.customers.create(body);
  }

  @Roles("ADMIN")
  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateCustomerRequestSchema }) body: UpdateCustomerRequest,
  ): Promise<CustomerInfo> {
    return this.customers.update(id, body);
  }
}

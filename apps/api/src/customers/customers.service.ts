import type {
  CreateCustomerRequest,
  CustomerInfo,
  CustomerStatus,
  UpdateCustomerRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { type Customer, Prisma } from "../generated/prisma/client.js";

function toCustomerInfo(customer: Customer): CustomerInfo {
  return { id: customer.id, name: customer.name, code: customer.code, status: customer.status };
}

function translate(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      throw new ApiError(409, "NAME_TAKEN", "A customer with this name or code already exists");
    }
    if (error.code === "P2025") throw new ApiError(404, "NOT_FOUND", "Customer not found");
  }
  throw error;
}

/** The customer list (C16, spec 4.5). Admins maintain it; everybody can read it. */
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  /** All customers, or only those with the given status, sorted by name. */
  async list(status?: CustomerStatus): Promise<CustomerInfo[]> {
    const customers = await this.prisma.customer.findMany({
      ...(status ? { where: { status } } : {}),
      orderBy: { name: "asc" },
    });
    return customers.map(toCustomerInfo);
  }

  async create(input: CreateCustomerRequest): Promise<CustomerInfo> {
    try {
      const customer = await this.prisma.customer.create({ data: input });
      // Everybody reads the customer list (D6).
      this.live.customers();
      return toCustomerInfo(customer);
    } catch (error) {
      translate(error);
    }
  }

  /** Renames, recodes, archives or reactivates a customer. Customers are never deleted. */
  async update(customerId: string, changes: UpdateCustomerRequest): Promise<CustomerInfo> {
    const data: Prisma.CustomerUpdateInput = {};
    if (changes.name !== undefined) data.name = changes.name;
    if (changes.code !== undefined) data.code = changes.code;
    if (changes.status !== undefined) data.status = changes.status;
    try {
      const customer = await this.prisma.customer.update({ where: { id: customerId }, data });
      // Shown in the list, on the cards and with the projects of everybody (D6).
      this.live.customers();
      return toCustomerInfo(customer);
    } catch (error) {
      translate(error);
    }
  }
}

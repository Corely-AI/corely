import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  CreateStudentInputSchema,
  GetCustomerInputSchema,
  ListCustomersInputSchema,
  UpdateStudentPatchSchema,
} from "@corely/contracts";
import { PartyApplication } from "../../application/party.application";
import {
  buildUseCaseContext,
  mapResultToHttp,
  resolveIdempotencyKey,
} from "../../../../shared/http/usecase-mappers";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity/adapters/http/cli-session.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";

const role = "STUDENT" as const;

/**
 * Customers with the student role. These routes fix the role, so a caller cannot reach a
 * customer of another kind through them, and accept a person only, not an organization. Unlike the other customer routes they also accept a
 * signed-in CLI session (`corely classes students`).
 *
 * Registered before `CustomersHttpController`, whose `customers/:id` would otherwise read
 * `students` as a record ID.
 */
@Controller("customers/students")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("parties")
export class StudentsHttpController {
  constructor(private readonly app: PartyApplication) {}

  @Get()
  @RequirePermission("party.customers.read")
  async list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const input = ListCustomersInputSchema.parse({
      cursor: query.cursor,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
      includeArchived: query.includeArchived === "true" || query.includeArchived === true,
      role,
      q: query.q,
    });
    const result = await this.app.listCustomers.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result);
  }

  @Post()
  @RequirePermission("party.customers.manage")
  async create(@Body() body: unknown, @Req() req: Request) {
    const parsed = CreateStudentInputSchema.parse(body);
    const result = await this.app.createCustomer.execute(
      { ...parsed, role, idempotencyKey: resolveIdempotencyKey(req) ?? parsed.idempotencyKey },
      buildUseCaseContext(req)
    );
    return mapResultToHttp(result).customer;
  }

  @Get(":id")
  @RequirePermission("party.customers.read")
  async get(@Param("id") id: string, @Req() req: Request) {
    const input = GetCustomerInputSchema.parse({ id, role });
    const result = await this.app.getCustomerById.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result).customer;
  }

  @Patch(":id")
  @RequirePermission("party.customers.manage")
  async update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const patch = UpdateStudentPatchSchema.parse(body);
    const result = await this.app.updateCustomer.execute(
      { id, role, patch },
      buildUseCaseContext(req)
    );
    return mapResultToHttp(result).customer;
  }
}

import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  MergeIdentitiesSchema,
  CreateCustomerInputSchema,
  ListCrmIdentitiesSchema,
  PartyEmploymentSchema,
  parseCrmContactFilterQuery,
  UpdateCustomerInputSchema,
} from "@corely/contracts";
import { PartyApplication, PartyCompanyService, IdentityMergeService } from "../../../party/public";
import { CrmIdentityQueryService } from "../../application/services/crm-identity-query.service";
import { CrmAudienceService } from "../../application/services/crm-audience.service";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import {
  buildUseCaseContext,
  mapResultToHttp,
  resolveIdempotencyKey,
} from "../../../../shared/http/usecase-mappers";

@AllowSurfaces("platform", "crm")
@Controller("crm/identities")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class CrmIdentitiesController {
  constructor(
    private readonly identities: CrmIdentityQueryService,
    private readonly app: PartyApplication,
    private readonly merging: IdentityMergeService,
    private readonly employment: PartyCompanyService,
    private readonly audience: CrmAudienceService
  ) {}
  /**
   * Filters: kind, q, tag (repeat), tagMatch=any|all, field=key=value (repeat),
   * permission=OPT_IN|EXISTING_CUSTOMER|NONE (repeat) and count=true for the total.
   */
  @Get()
  @RequirePermission("crm.deals.read", "party.customers.read")
  list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const filter = parseCrmContactFilterQuery(query);
    return this.audience.listContacts(
      buildUseCaseContext(req).tenantId,
      ListCrmIdentitiesSchema.parse({
        ...filter,
        kind: query.kind,
        cursor: query.cursor,
        pageSize: query.pageSize ? Number(query.pageSize) : undefined,
        includeCount: query.count === "true" || query.includeCount === "true",
      })
    );
  }
  @Get(":id")
  @RequirePermission("crm.deals.read", "party.customers.read")
  async get(@Param("id") id: string, @Req() req: Request) {
    return this.identities.get(buildUseCaseContext(req).tenantId, id);
  }
  @Post()
  @RequirePermission("crm.deals.manage", "party.customers.manage")
  async create(@Body() body: unknown, @Req() req: Request) {
    const parsed = CreateCustomerInputSchema.parse(body);
    const result = await this.app.createCustomer.execute(
      {
        ...parsed,
        role: "CONTACT",
        idempotencyKey: resolveIdempotencyKey(req) ?? parsed.idempotencyKey,
      },
      buildUseCaseContext(req)
    );
    const { customer } = mapResultToHttp(result);
    return this.identities.get(buildUseCaseContext(req).tenantId, customer.id);
  }
  @Patch(":id")
  @RequirePermission("crm.deals.manage", "party.customers.manage", "party.customers.read")
  async update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const identity = await this.get(id, req);
    const input = UpdateCustomerInputSchema.parse({
      id,
      role: identity.roles.includes("CONTACT") ? "CONTACT" : "CUSTOMER",
      patch: body,
    });
    mapResultToHttp(await this.app.updateCustomer.execute(input, buildUseCaseContext(req)));
    return this.get(id, req);
  }
  @Post(":id/archive")
  @RequirePermission("crm.deals.manage", "party.customers.manage", "party.customers.read")
  async archive(@Param("id") id: string, @Req() req: Request) {
    const identity = await this.get(id, req);
    mapResultToHttp(
      await this.app.archiveCustomer.execute(
        {
          id,
          role: identity.roles.includes("CONTACT") ? "CONTACT" : "CUSTOMER",
        },
        buildUseCaseContext(req)
      )
    );
    return this.get(id, req);
  }
  @Post(":id/restore")
  @RequirePermission("crm.deals.manage", "party.customers.manage", "party.customers.read")
  async restore(@Param("id") id: string, @Req() req: Request) {
    const identity = await this.get(id, req);
    mapResultToHttp(
      await this.app.unarchiveCustomer.execute(
        {
          id,
          role: identity.roles.includes("CONTACT") ? "CONTACT" : "CUSTOMER",
        },
        buildUseCaseContext(req)
      )
    );
    return this.get(id, req);
  }
  @Get(":id/duplicates")
  @RequirePermission("crm.deals.read", "party.customers.read", "party.identities.merge")
  duplicates(@Param("id") id: string, @Req() req: Request) {
    return this.merging.duplicates(id, buildUseCaseContext(req));
  }
  @Get(":id/merge-preview/:targetId")
  @RequirePermission("crm.deals.read", "party.customers.read", "party.identities.merge")
  preview(@Param("id") id: string, @Param("targetId") targetId: string, @Req() req: Request) {
    return this.merging.preview(id, targetId, buildUseCaseContext(req));
  }
  @Post(":id/merge")
  @RequirePermission(
    "crm.deals.manage",
    "party.customers.read",
    "party.customers.manage",
    "party.identities.merge"
  )
  merge(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.merging.merge(id, MergeIdentitiesSchema.parse(body), buildUseCaseContext(req));
  }
  @Get(":id/email-permission")
  @RequirePermission("crm.deals.read", "party.customers.read")
  emailPermission(@Param("id") id: string, @Req() req: Request) {
    return this.audience.getPermission(buildUseCaseContext(req), id);
  }
  @Put(":id/email-permission")
  @RequirePermission("crm.audience.manage", "party.customers.read")
  setEmailPermission(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.audience.setPermission(buildUseCaseContext(req), id, body);
  }
  @Get(":id/company")
  @RequirePermission("crm.deals.read", "party.customers.read")
  company(@Param("id") id: string, @Req() req: Request) {
    return this.employment.get(id, buildUseCaseContext(req));
  }
  @Put(":id/company")
  @RequirePermission("crm.deals.manage", "party.customers.manage", "party.customers.read")
  setCompany(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.employment.set(id, PartyEmploymentSchema.parse(body), buildUseCaseContext(req));
  }
}

import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "@/modules/identity";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { MailBatchService } from "../../application/services/mail-batch.service";

/** Batch email to a saved segment. The service rechecks access inside each transaction. */
@AllowSurfaces("platform", "crm")
@Controller("crm/mail-batches")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.mail.batch", "crm.mail.send", "crm.deals.read", "party.customers.read")
export class CrmMailBatchesController {
  constructor(private readonly batches: MailBatchService) {}

  @Get()
  list(@Req() req: Request) {
    return this.batches.list(buildUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: Request) {
    return this.batches.create(buildUseCaseContext(req), body);
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.batches.get(buildUseCaseContext(req), id);
  }

  @Post(":id/preview")
  preview(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.batches.preview(buildUseCaseContext(req), id, body);
  }

  /** The approval step. Requires approved: true; nothing is sent before this call. */
  @Post(":id/send")
  send(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.batches.send(buildUseCaseContext(req), id, body);
  }

  @Post(":id/cancel")
  cancel(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.batches.cancel(buildUseCaseContext(req), id, body);
  }
}

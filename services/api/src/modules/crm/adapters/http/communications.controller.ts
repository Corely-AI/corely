import { Body, Controller, ForbiddenException, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  CreateCommunicationDraftInputSchema,
  LogCommunicationInputSchema,
  SendCommunicationInputSchema,
} from "@corely/contracts";
import { CrmApplication } from "../../application/crm.application";
import { CrmNotesService } from "../../application/services/crm-notes.service";
import { buildUseCaseContext, mapResultToHttp } from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequirePermission,
  hasAuthorizedPermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";

import { EntitlementGuard, RequireApp } from "../../../platform/public";

@AllowSurfaces("platform", "crm")
@Controller("crm/communications")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class CommunicationsHttpController {
  constructor(
    private readonly app: CrmApplication,
    private readonly notes: CrmNotesService
  ) {}

  @Post("draft")
  @RequirePermission("crm.activities.manage")
  async draft(@Body() body: unknown, @Req() req: Request) {
    const input = CreateCommunicationDraftInputSchema.parse(body);
    this.assertLinkAccess(req, input);
    const ctx = buildUseCaseContext(req);
    const result = await this.app.createCommunicationDraft.execute(input, ctx);
    return mapResultToHttp(result);
  }

  @Post(":id/send")
  @RequirePermission("crm.activities.manage")
  async send(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = SendCommunicationInputSchema.parse({
      ...(body as Record<string, unknown>),
      communicationId: id,
    });
    const ctx = buildUseCaseContext(req);
    await this.notes.assertActivityAccess(
      id,
      {
        deals: hasAuthorizedPermission(req, "crm.deals.read"),
        parties: hasAuthorizedPermission(req, "party.customers.read"),
      },
      ctx
    );
    const result = await this.app.sendCommunication.execute(input, ctx);
    return mapResultToHttp(result);
  }

  private assertLinkAccess(req: Request, links: { dealId?: string; partyId?: string }) {
    if (links.dealId && !hasAuthorizedPermission(req, "crm.deals.read")) {
      throw new ForbiddenException("Selecting a deal requires crm.deals.read");
    }
    if (links.partyId && !hasAuthorizedPermission(req, "party.customers.read")) {
      throw new ForbiddenException("Selecting a customer requires party.customers.read");
    }
  }

  @Post("log")
  @RequirePermission("crm.activities.manage")
  async log(@Body() body: unknown, @Req() req: Request) {
    const input = LogCommunicationInputSchema.parse(body);
    this.assertLinkAccess(req, input);
    const ctx = buildUseCaseContext(req);
    const result = await this.app.logCommunication.execute(input, ctx);
    return mapResultToHttp(result);
  }
}

export { CommunicationsWebhookController } from "./communications-webhook.controller";

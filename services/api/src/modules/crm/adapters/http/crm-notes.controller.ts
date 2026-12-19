import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { ForbiddenError } from "@corely/kernel";
import { CrmJobAccessService } from "../../application/services/crm-job-access.service";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import {
  PinCrmNoteSchema,
  RemoveCrmNoteAttachmentSchema,
  UploadCrmNoteAttachmentSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequirePermission,
  hasAuthorizedPermission,
} from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { AllowSurfaces } from "../../../../shared/surface";
import { CrmNotesService } from "../../application/services/crm-notes.service";

const access = (req: Request) => ({
  deals: hasAuthorizedPermission(req, "crm.deals.read"),
  parties: hasAuthorizedPermission(req, "party.customers.read"),
});
@AllowSurfaces("platform", "crm")
@Controller("crm/notes")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class CrmNotesController {
  constructor(
    private readonly notes: CrmNotesService,
    private readonly currentAccess: CrmJobAccessService
  ) {}
  @Get(":id")
  @RequirePermission("crm.activities.read")
  async get(@Param("id") id: string, @Req() req: Request) {
    const ctx = buildUseCaseContext(req);
    const { permissions } = await this.currentAccess.current(ctx);
    if (!hasPermission(permissions, "crm.activities.read")) {
      throw new ForbiddenError("Current note read access is required");
    }
    const note = await this.notes.getNote(
      id,
      {
        deals: hasPermission(permissions, "crm.deals.read"),
        parties: hasPermission(permissions, "party.customers.read"),
      },
      ctx
    );
    await this.currentAccess.assert(ctx, [
      "crm.activities.read",
      ...(note.dealId || note.leadId ? ["crm.deals.read"] : []),
      ...(note.partyId ? ["party.customers.read"] : []),
    ]);
    return note;
  }
  @Get("pinned/:entityType/:entityId")
  @RequirePermission("crm.activities.read")
  pinned(
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
    @Query("cursor") cursor: string | undefined,
    @Req() req: Request
  ) {
    return this.notes.pinned(
      z.enum(["party", "deal", "lead"]).parse(entityType),
      entityId,
      z.string().max(200).optional().parse(cursor),
      access(req),
      buildUseCaseContext(req)
    );
  }
  @Post(":id/pin")
  @RequirePermission("crm.activities.manage", "crm.activities.read")
  pin(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.notes.pin(id, PinCrmNoteSchema.parse(body), access(req), buildUseCaseContext(req));
  }
  @Post(":id/attachments")
  @RequirePermission("crm.activities.manage", "crm.activities.read")
  upload(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.notes.upload(
      id,
      UploadCrmNoteAttachmentSchema.parse(body),
      access(req),
      buildUseCaseContext(req)
    );
  }
  @Delete(":id/attachments/:documentId")
  @RequirePermission("crm.activities.manage", "crm.activities.read")
  remove(
    @Param("id") id: string,
    @Param("documentId") documentId: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    return this.notes.remove(
      id,
      documentId,
      RemoveCrmNoteAttachmentSchema.parse(body).idempotencyKey,
      access(req),
      buildUseCaseContext(req)
    );
  }
  @Get(":id/attachments/:documentId")
  @RequirePermission("crm.activities.read")
  async download(
    @Param("id") id: string,
    @Param("documentId") documentId: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    const { bytes, attachment } = await this.notes.download(
      id,
      documentId,
      access(req),
      buildUseCaseContext(req)
    );
    res.setHeader("Content-Type", attachment.contentType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
    res.send(bytes);
  }
}

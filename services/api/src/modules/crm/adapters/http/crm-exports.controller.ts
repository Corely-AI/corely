import { Body, Controller, Get, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  CreateCrmExportSchema,
  CrmExportCommandSchema,
  CrmRecordKindSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmExportService } from "../../application/services/crm-export.service";
import { CrmExportAccessService } from "../../application/services/crm-export-access.service";
import { CrmExportDownloadService } from "../../application/services/crm-export-download.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/exports")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.exports.manage", "crm.deals.read")
export class CrmExportsController {
  constructor(
    private readonly exports: CrmExportService,
    private readonly access: CrmExportAccessService,
    private readonly downloads: CrmExportDownloadService
  ) {}
  @Get()
  list(@Req() req: Request) {
    return this.exports.list(buildUseCaseContext(req));
  }
  @Get("metadata/:object")
  metadata(@Param("object") object: string, @Req() req: Request) {
    return this.access.metadata(buildUseCaseContext(req), CrmRecordKindSchema.parse(object));
  }
  @Post()
  create(@Body() body: unknown, @Req() req: Request) {
    return this.exports.create(CreateCrmExportSchema.parse(body), buildUseCaseContext(req));
  }
  @Get(":id")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.exports.get(id, buildUseCaseContext(req));
  }
  @Post(":id/resume")
  resume(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.exports.resume(
      id,
      CrmExportCommandSchema.parse(body).idempotencyKey,
      buildUseCaseContext(req)
    );
  }
  @Post(":id/cancel")
  cancel(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.exports.cancel(
      id,
      CrmExportCommandSchema.parse(body).idempotencyKey,
      buildUseCaseContext(req)
    );
  }
  @Get(":id/download")
  async download(@Param("id") id: string, @Req() req: Request, @Res() res: Response) {
    const { bytes, fileName } = await this.downloads.download(id, buildUseCaseContext(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", 'attachment; filename="' + fileName + '"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.send(bytes);
  }
}

import { Body, Controller, Get, Param, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  CrmImportUploadSchema,
  CrmImportConfigureSchema,
  CrmImportConfirmSchema,
  CrmImportResumeSchema,
  CrmImportDestinationSchema,
  CrmImportMetadataSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { importDestinationFields } from "../../domain/crm-import-mapping";
import { CrmImportService } from "../../application/services/crm-import.service";
import { CrmImportAccessService } from "../../application/services/crm-import-access.service";
import { CrmImportValuesService } from "../../application/services/crm-import-values.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/imports")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.imports.manage", "crm.deals.read")
export class CrmImportsController {
  constructor(
    private readonly imports: CrmImportService,
    private readonly access: CrmImportAccessService,
    private readonly values: CrmImportValuesService
  ) {}
  @Get()
  list(@Req() req: Request) {
    return this.imports.list(buildUseCaseContext(req));
  }
  @Get("metadata/:destination")
  async metadata(@Param("destination") raw: string, @Req() req: Request) {
    const destination = CrmImportDestinationSchema.parse(raw),
      ctx = buildUseCaseContext(req);
    await this.access.assert(ctx, destination);
    const definitions = await this.values.definitions(ctx.tenantId, destination);
    return CrmImportMetadataSchema.parse({
      fields: importDestinationFields(destination),
      customFields: definitions.map((def) => ({
        ...def,
        description: def.description ?? undefined,
        createdAt: def.createdAt.toISOString(),
        updatedAt: def.updatedAt.toISOString(),
      })),
    });
  }
  @Post()
  upload(@Body() body: unknown, @Req() req: Request) {
    return this.imports.upload(CrmImportUploadSchema.parse(body), buildUseCaseContext(req));
  }
  @Get(":id")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.imports.get(id, buildUseCaseContext(req));
  }
  @Post(":id/preview")
  preview(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.imports.configure(
      id,
      CrmImportConfigureSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
  @Post(":id/confirm")
  confirm(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.imports.confirm(id, CrmImportConfirmSchema.parse(body), buildUseCaseContext(req));
  }
  @Post(":id/resume")
  resume(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.imports.resume(
      id,
      CrmImportResumeSchema.parse(body).idempotencyKey,
      buildUseCaseContext(req)
    );
  }
  @Post(":id/cancel")
  cancel(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.imports.cancel(
      id,
      CrmImportResumeSchema.parse(body).idempotencyKey,
      buildUseCaseContext(req)
    );
  }
  @Get(":id/rows")
  rows(@Param("id") id: string, @Query("offset") offset: string | undefined, @Req() req: Request) {
    return this.imports.rows(
      id,
      z.coerce
        .number()
        .int()
        .min(0)
        .max(1000)
        .parse(offset ?? 0),
      buildUseCaseContext(req)
    );
  }
  @Get(":id/errors")
  async errors(@Param("id") id: string, @Req() req: Request, @Res() res: Response) {
    const bytes = await this.imports.errorReport(id, buildUseCaseContext(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Disposition", 'attachment; filename="crm-import-errors.csv"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.send(bytes);
  }
}

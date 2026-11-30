import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { InvoiceAccountantExportQuerySchema } from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import type { Request } from "express";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp, RequireCapability } from "../../../platform/public";
import { ExportInvoiceForAccountantUseCase } from "../../application/use-cases/export-invoice-for-accountant.usecase";

@Controller("invoices/:invoiceId/accountant-export")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("invoices")
export class InvoiceAccountantExportController {
  constructor(private readonly exportInvoice: ExportInvoiceForAccountantUseCase) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("sales.invoices.read")
  @RequireCapability("invoices.pdf")
  async download(
    @Param("invoiceId") invoiceId: string,
    @Query() query: unknown,
    @Req() req: Request
  ) {
    if (!InvoiceAccountantExportQuerySchema.safeParse(query).success) {
      throw new BadRequestException({
        code: "INVOICE_ACCOUNTANT_FORMAT_UNSUPPORTED",
        message: "Accountant handoff supports ZIP only.",
      });
    }
    try {
      const file = await this.exportInvoice.execute(invoiceId, buildUseCaseContext(req));
      return new StreamableFile(file.bytes, {
        type: "application/zip",
        disposition: `attachment; filename="${file.filename}"`,
      });
    } catch (error) {
      if (error instanceof UseCaseError) {
        throw toHttpException(error);
      }
      throw error;
    }
  }
}

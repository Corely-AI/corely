import { FinalizeVietnamesePeriodReportInputSchema } from "@corely/contracts";
import { Body, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { accountingPermissions } from "../../accounting.permissions";
import { VietnamesePeriodReportService } from "../../application/services/vietnamese-period-report.service";
import {
  AccountingAccessGuard,
  AccountingPilotScope,
  getAccountingPilotContext,
  type AccountingRequest,
} from "./accounting-access.guard";

@Controller("accounting/vietnam-period-reports")
@UseGuards(AuthGuard, RbacGuard, AccountingAccessGuard)
export class VietnamesePeriodReportController {
  constructor(private readonly reports: VietnamesePeriodReportService) {}

  @Get(":periodId")
  @AccountingPilotScope("active")
  @RequirePermission(accountingPermissions.read)
  get(@Param("periodId") periodId: string, @Req() req: AccountingRequest) {
    return this.reports.get(periodId, getAccountingPilotContext(req));
  }

  @Post(":periodId/exports")
  @AccountingPilotScope("active")
  @RequirePermission(accountingPermissions.period)
  create(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    return this.reports.create(
      periodId,
      FinalizeVietnamesePeriodReportInputSchema.parse(body),
      getAccountingPilotContext(req)
    );
  }

  @Get(":periodId/exports/:exportId")
  @AccountingPilotScope("active")
  @RequirePermission(accountingPermissions.read)
  download(
    @Param("periodId") periodId: string,
    @Param("exportId") exportId: string,
    @Req() req: AccountingRequest
  ) {
    return this.reports.download(periodId, exportId, getAccountingPilotContext(req));
  }
}

import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  VietnameseEInvoicePrepareReplacementInputSchema,
  VietnameseEInvoiceReconcileInputSchema,
  VietnameseEInvoiceReviewInputSchema,
  VietnameseEInvoiceSettingsInputSchema,
} from "@corely/contracts";
import { ForbiddenError, isErr } from "@corely/kernel";
import type { Response } from "express";
import { z } from "zod";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import type { ContextAwareRequest } from "../../../../shared/request-context";
import { AllowSurfaces } from "../../../../shared/surface";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import {
  hasAuthorizedPermission,
  RbacGuard,
  RequirePermission,
} from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { VietnameseEInvoiceWorkflowService } from "../../application/services/vietnamese-einvoice-workflow.service";
import { InvoicesApplication } from "../../application/invoices.application";

const readPermission = "sales.invoices.read";
const issuePermission = "sales.invoices.issue";
const voidPermission = "sales.invoices.void";
const settingsPermission = "accounting.setup.manage";

function member(request: ContextAwareRequest) {
  const { tenantId, workspaceId, userId } = buildUseCaseContext(request);
  if (!tenantId || !workspaceId || !userId) {
    throw new ForbiddenError("Select an authorized workspace before using Vietnamese e-invoices.");
  }
  return { tenantId, workspaceId, userId };
}

@Controller("invoices")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("invoices")
@AllowSurfaces("platform", "app")
export class VietnameseEInvoiceController {
  constructor(
    private readonly workflow: VietnameseEInvoiceWorkflowService,
    private readonly invoices: InvoicesApplication
  ) {}

  @Get("vietnam-einvoice/settings")
  @AllowSurfaces("platform")
  @RequirePermission(settingsPermission)
  getSettings(@Req() request: ContextAwareRequest) {
    return this.workflow.getSettings(member(request));
  }

  @Put("vietnam-einvoice/settings")
  @AllowSurfaces("platform")
  @RequirePermission(settingsPermission)
  configure(@Req() request: ContextAwareRequest, @Body() body: unknown) {
    const principal = member(request);
    return this.workflow.configure(
      principal,
      principal.userId,
      VietnameseEInvoiceSettingsInputSchema.parse(body)
    );
  }

  @Get(":invoiceId/vietnam-einvoice")
  @RequirePermission(readPermission)
  get(@Req() request: ContextAwareRequest, @Param("invoiceId") invoiceId: string) {
    return this.workflow.getView(
      { ...member(request), invoiceId },
      hasAuthorizedPermission(request, issuePermission),
      hasAuthorizedPermission(request, voidPermission)
    );
  }

  @Post(":invoiceId/vietnam-einvoice/prepare-replacement")
  @RequirePermission(readPermission, issuePermission, voidPermission)
  async prepareReplacement(
    @Req() request: ContextAwareRequest,
    @Param("invoiceId") invoiceId: string,
    @Body() body: unknown
  ) {
    const principal = member(request);
    const input = VietnameseEInvoicePrepareReplacementInputSchema.parse(body);
    const owner = { ...principal, invoiceId };
    const proof = input.recoverRejected
      ? await this.workflow.verifyRejectedReplacementForRecovery(owner)
      : await this.workflow.verifyOriginalForReplacement(owner);
    const result = await this.invoices.cancelInvoice.prepareElectronicReplacement(
      invoiceId,
      input,
      proof,
      buildUseCaseContext(request)
    );
    if (isErr(result)) {
      throw result.error;
    }
    return result.value;
  }

  @Post(":invoiceId/vietnam-einvoice/review")
  @RequirePermission(readPermission, issuePermission)
  review(
    @Req() request: ContextAwareRequest,
    @Param("invoiceId") invoiceId: string,
    @Body() body: unknown
  ) {
    const principal = member(request);
    return this.workflow.review(
      { ...principal, invoiceId },
      principal.userId,
      VietnameseEInvoiceReviewInputSchema.parse(body),
      true
    );
  }

  @Post(":invoiceId/vietnam-einvoice/submit")
  @RequirePermission(readPermission, issuePermission)
  submit(@Req() request: ContextAwareRequest, @Param("invoiceId") invoiceId: string) {
    const principal = member(request);
    return this.workflow.dispatch({ ...principal, invoiceId }, principal.userId, "submit", true);
  }

  @Post(":invoiceId/vietnam-einvoice/reconcile")
  @RequirePermission(readPermission, issuePermission)
  reconcile(
    @Req() request: ContextAwareRequest,
    @Param("invoiceId") invoiceId: string,
    @Body() body: unknown
  ) {
    const principal = member(request);
    const input = VietnameseEInvoiceReconcileInputSchema.parse(body ?? {});
    return this.workflow.dispatch(
      { ...principal, invoiceId },
      principal.userId,
      input.retryUnseen ? "retry" : "reconcile",
      true
    );
  }

  @Get(":invoiceId/vietnam-einvoice/xml")
  @RequirePermission(readPermission)
  async xml(
    @Req() request: ContextAwareRequest,
    @Param("invoiceId") invoiceId: string,
    @Res() response: Response
  ) {
    const xml = await this.workflow.download({ ...member(request), invoiceId });
    response.set({
      "Content-Type": "application/xml",
      "Content-Disposition": `attachment; filename="${invoiceId}.xml"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.send(xml);
  }
}

@Controller("integrations/misa/einvoice")
@AllowSurfaces("platform")
export class MisaVietnameseEInvoiceCallbackController {
  constructor(private readonly workflow: VietnameseEInvoiceWorkflowService) {}

  @Post("callback")
  @HttpCode(204)
  async notify(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    const input = z.object({ RefID: z.string().uuid() }).parse(body);
    await this.workflow.notification(authorization, input.RefID);
  }
}

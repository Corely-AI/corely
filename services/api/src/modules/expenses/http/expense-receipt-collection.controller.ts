import { Body, Controller, Get, Header, Post, Query, Req, UseGuards } from "@nestjs/common";
import { UploadExpenseReceiptSchema } from "@corely/contracts";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../identity/adapters/http/cli-session.guard";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { ExpenseReceiptEmail } from "../application/expense-receipt-email";
import { ExpenseReceiptAccess, parseReceiptBody, runReceiptUseCase } from "./expense-receipt-http";

// The only receipt routes a Corely CLI session can use: list the inbox and upload a receipt.
// CliSessionGuard accepts a CLI session that arrives through the trusted ingress. Every other
// receipt route lives in ExpenseReceiptEmailController, which does not accept CLI sessions.
@Controller("expense-receipts")
@UseGuards(CliSessionGuard, AuthGuard)
export class ExpenseReceiptCollectionController {
  constructor(
    private readonly receipts: ExpenseReceiptEmail,
    private readonly access: ExpenseReceiptAccess
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async list(@Req() req: ContextAwareRequest, @Query("after") after?: string) {
    return this.receipts.list((await this.access.actor(req)).actor, after);
  }

  @Post()
  @Header("Cache-Control", "no-store")
  async upload(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const { actor } = await this.access.actor(req);
    const { fileName, contentType, base64, idempotencyKey, companyCapture } = parseReceiptBody(
      UploadExpenseReceiptSchema,
      body
    );
    const bytes = Buffer.from(base64, "base64");
    return runReceiptUseCase(() =>
      this.receipts.upload(actor, { fileName, contentType, bytes, idempotencyKey, companyCapture })
    );
  }
}

import { Body, Controller, Get, Header, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import {
  AssignExpenseReceiptSchema,
  ClearSpendHoldSchema,
  SetExpenseReceiptEmailSchema,
  UpdateExpenseReceiptDraftSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { ExpenseReceiptEmail } from "../application/expense-receipt-email";
import { ExpenseReceiptAccess, parseReceiptBody, runReceiptUseCase } from "./expense-receipt-http";

// Receipt settings, single receipts, assignment, editing and submission. These routes do not
// accept Corely CLI sessions. The list and upload routes are in ExpenseReceiptCollectionController.
@Controller("expense-receipts")
@UseGuards(AuthGuard)
export class ExpenseReceiptEmailController {
  constructor(
    private readonly receipts: ExpenseReceiptEmail,
    private readonly access: ExpenseReceiptAccess
  ) {}

  @Get("settings")
  @Header("Cache-Control", "no-store")
  async settings(@Req() req: ContextAwareRequest) {
    const { actor, slug } = await this.access.actor(req);
    return this.receipts.settings(actor, slug);
  }

  @Patch("settings")
  async setSettings(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const { actor, slug } = await this.access.actor(req);
    const { enabled } = parseReceiptBody(SetExpenseReceiptEmailSchema, body);
    return runReceiptUseCase(() => this.receipts.setEnabled(actor, slug, enabled));
  }

  @Post("settings/personal-address")
  @Header("Cache-Control", "no-store")
  async personalAddress(@Req() req: ContextAwareRequest) {
    const { actor, slug } = await this.access.actor(req);
    return runReceiptUseCase(() => this.receipts.enablePersonal(actor, slug));
  }

  @Get(":id")
  @Header("Cache-Control", "no-store")
  async get(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const { actor } = await this.access.actor(req);
    return runReceiptUseCase(() => this.receipts.get(actor, id));
  }

  @Get(":id/spend-safety")
  @Header("Cache-Control", "no-store")
  async safety(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const { actor } = await this.access.actor(req);
    return runReceiptUseCase(() => this.receipts.safety(actor, id));
  }

  @Post(":id/spend-safety/clear")
  async clearSafety(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    const { actor } = await this.access.actor(req);
    const input = parseReceiptBody(ClearSpendHoldSchema, body);
    return runReceiptUseCase(() => this.receipts.clearSafety(actor, id, input));
  }

  @Post(":id/spend-safety/request-review")
  @Header("Cache-Control", "no-store")
  async requestSafetyReview(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const { actor } = await this.access.actor(req);
    return runReceiptUseCase(() => this.receipts.requestSafetyReview(actor, id));
  }

  @Get(":id/original")
  @Header("Cache-Control", "no-store")
  async original(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const { actor } = await this.access.actor(req);
    return runReceiptUseCase(() => this.receipts.original(actor, id));
  }

  @Patch(":id")
  async update(@Req() req: ContextAwareRequest, @Param("id") id: string, @Body() body: unknown) {
    const { actor } = await this.access.actor(req);
    const { submit, ...fields } = parseReceiptBody(UpdateExpenseReceiptDraftSchema, body);
    return runReceiptUseCase(() => this.receipts.update(actor, id, fields, submit));
  }

  @Post(":id/assignment")
  async assign(@Req() req: ContextAwareRequest, @Param("id") id: string, @Body() body: unknown) {
    const { actor } = await this.access.actor(req);
    const { userId } = parseReceiptBody(AssignExpenseReceiptSchema, body);
    return runReceiptUseCase(() => this.receipts.assign(actor, id, userId));
  }
}

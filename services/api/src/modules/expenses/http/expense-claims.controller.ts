import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { ClaimReviewSettingsUseCase } from "../application/claims/claim-review-settings.usecase";
import { ClaimReviewUseCase } from "../application/claims/claim-review.usecase";
import { ExpenseClaimsUseCase } from "../application/claims/expense-claims.usecase";

@Controller("expense-claims")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ExpenseClaimsController {
  constructor(
    @Inject(ExpenseClaimsUseCase) private readonly claims: ExpenseClaimsUseCase,
    @Inject(ClaimReviewUseCase) private readonly reviews: ClaimReviewUseCase,
    @Inject(ClaimReviewSettingsUseCase) private readonly settings: ClaimReviewSettingsUseCase
  ) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.claims.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.claims.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get("options")
  options(@Req() req: ContextAwareRequest) {
    return this.claims.options(toUseCaseContext(req));
  }

  @Get("review-settings")
  reviewSettings(@Req() req: ContextAwareRequest) {
    return this.settings.get(toUseCaseContext(req));
  }

  @Put("review-settings")
  saveReviewSettings(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.settings.save(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":id")
  detail(@Param("id", ParseUUIDPipe) id: string, @Req() req: ContextAwareRequest) {
    return this.claims.detail(id, toUseCaseContext(req));
  }

  @Patch(":id")
  update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.update(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":id/submit")
  submit(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.submit(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":id/recall")
  recall(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.recall(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":id/withdraw")
  withdraw(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.withdraw(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":id/spend-safety")
  safety(@Param("id", ParseUUIDPipe) id: string, @Req() req: ContextAwareRequest) {
    return this.reviews.safety(id, toUseCaseContext(req));
  }

  @Post(":id/spend-safety/clear")
  clearSafety(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.reviews.clearSafety(id, body, toUseCaseContext(req));
  }

  @Post(":id/decision")
  decide(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.reviews.decide(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":id/receipts")
  addReceipt(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.addReceipt(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Delete(":id/receipts/:receiptId")
  removeReceipt(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("receiptId", ParseUUIDPipe) receiptId: string,
    @Query("version") version: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.removeReceipt(
      id,
      receiptId,
      { version: Number(version) },
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Get(":id/receipts/:receiptId/download")
  download(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("receiptId", ParseUUIDPipe) receiptId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.claims.receiptUrl(id, receiptId, toUseCaseContext(req));
  }
}

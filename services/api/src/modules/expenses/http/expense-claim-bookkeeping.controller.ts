import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { ClaimExportsUseCase } from "../application/claims/claim-exports.usecase";
import { ClaimReimbursementUseCase } from "../application/claims/claim-reimbursement.usecase";

/** Bookkeeping part of `/expense-claims`. Registered first, because `exports` is not a claim id. */
@Controller("expense-claims")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ExpenseClaimBookkeepingController {
  constructor(
    @Inject(ClaimReimbursementUseCase) private readonly payments: ClaimReimbursementUseCase,
    @Inject(ClaimExportsUseCase) private readonly exports: ClaimExportsUseCase
  ) {}

  @Get("exports")
  listExports(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.exports.list(query, toUseCaseContext(req));
  }

  @Post("exports")
  createExport(@Req() req: ContextAwareRequest) {
    return this.exports.create(resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get("exports/:batchId")
  exportDetail(@Param("batchId", ParseUUIDPipe) id: string, @Req() req: ContextAwareRequest) {
    return this.exports.detail(id, toUseCaseContext(req));
  }

  @Get("exports/:batchId/csv")
  exportFile(@Param("batchId", ParseUUIDPipe) id: string, @Req() req: ContextAwareRequest) {
    return this.exports.file(id, toUseCaseContext(req));
  }

  @Post(":id/reimbursements")
  record(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.payments.record(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post(":id/reimbursements/:reimbursementId/void")
  void(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("reimbursementId", ParseUUIDPipe) reimbursementId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const context = toUseCaseContext(req);
    return this.payments.void(id, reimbursementId, body, resolveIdempotencyKey(req), context);
  }

  @Post(":id/reopen")
  reopen(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.payments.reopen(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}

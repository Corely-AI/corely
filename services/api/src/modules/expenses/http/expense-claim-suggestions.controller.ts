import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { ClaimDuplicatesUseCase } from "../application/claims/claim-duplicates.usecase";
import { ClaimReceiptReadingUseCase } from "../application/claims/claim-receipt-reading.usecase";

/** Suggestions for a claim. Neither route changes the claim. */
@Controller("expense-claims")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ExpenseClaimSuggestionsController {
  constructor(
    @Inject(ClaimReceiptReadingUseCase) private readonly readings: ClaimReceiptReadingUseCase,
    @Inject(ClaimDuplicatesUseCase) private readonly duplicates: ClaimDuplicatesUseCase
  ) {}

  @Get(":id/duplicates")
  findDuplicates(@Param("id", ParseUUIDPipe) id: string, @Req() req: ContextAwareRequest) {
    return this.duplicates.find(id, toUseCaseContext(req));
  }

  @Post(":id/receipts/:receiptId/reading")
  read(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("receiptId", ParseUUIDPipe) receiptId: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.readings.read(id, receiptId, toUseCaseContext(req));
  }
}

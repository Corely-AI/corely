import { Controller, Header, HttpCode, Inject, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { DraftSupportReplyUseCase } from "../../application/use-cases/draft-support-reply.usecase";

@Controller("copilot/support")
@UseGuards(AuthGuard)
export class SupportReplyDraftController {
  constructor(
    @Inject(DraftSupportReplyUseCase) private readonly drafts: DraftSupportReplyUseCase
  ) {}

  @Post("tickets/:ticketId/draft")
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  draft(@Param("ticketId") ticketId: string, @Req() request: ContextAwareRequest) {
    return this.drafts.execute(ticketId, toUseCaseContext(request));
  }
}

import {
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { DraftInitiativeProgressUseCase } from "../../application/use-cases/draft-initiative-progress.usecase";

@Controller("copilot/initiatives")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class InitiativeProgressDraftController {
  constructor(
    @Inject(DraftInitiativeProgressUseCase)
    private readonly drafts: DraftInitiativeProgressUseCase
  ) {}

  /** POST because it calls the model; it changes no record. */
  @Post(":initiativeId/progress-draft")
  @HttpCode(200)
  draft(@Param("initiativeId") initiativeId: string, @Req() request: ContextAwareRequest) {
    return this.drafts.execute(initiativeId, toUseCaseContext(request));
  }
}

import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RosterPublicationsUseCase } from "../../application/roster-publications.usecase";

/** Thin HTTP adapter for publishing roster versions and reading publication history. */
@Controller("shifts/periods/:periodId")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class RosterPublicationsController {
  constructor(
    @Inject(RosterPublicationsUseCase) private readonly publications: RosterPublicationsUseCase
  ) {}

  @Post("publish")
  publish(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.publications.publish(
      periodId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Get("publications")
  list(@Param("periodId") periodId: string, @Req() req: ContextAwareRequest) {
    return this.publications.list(periodId, toUseCaseContext(req));
  }

  @Get("publications/:version")
  detail(
    @Param("periodId") periodId: string,
    @Param("version") version: string,
    @Req() req: ContextAwareRequest
  ) {
    return this.publications.detail(periodId, version, toUseCaseContext(req));
  }
}

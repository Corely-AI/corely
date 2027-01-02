import {
  Body,
  Controller,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { MilestonesUseCase } from "../../application/milestones.usecase";

/** Thin HTTP adapter for the milestones of an initiative. */
@Controller("initiatives/:id/milestones")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class MilestonesController {
  constructor(@Inject(MilestonesUseCase) private readonly milestones: MilestonesUseCase) {}

  @Post()
  add(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.milestones.add(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Post("order")
  order(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.milestones.order(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Patch(":milestoneId")
  update(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.milestones.update(
      id,
      milestoneId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  @Post(":milestoneId/reach")
  reach(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.setReached(id, milestoneId, true, body, req);
  }

  @Post(":milestoneId/reopen")
  reopen(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.setReached(id, milestoneId, false, body, req);
  }

  @Post(":milestoneId/remove")
  remove(
    @Param("id") id: string,
    @Param("milestoneId") milestoneId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    return this.milestones.remove(
      id,
      milestoneId,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }

  private setReached(
    id: string,
    milestoneId: string,
    reached: boolean,
    body: unknown,
    req: ContextAwareRequest
  ) {
    return this.milestones.setReached(
      id,
      milestoneId,
      reached,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}

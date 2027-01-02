import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import {
  InitiativesUseCase,
  type InitiativeLifecycleCommand,
} from "../../application/initiatives.usecase";

/** Thin HTTP adapter for the initiative register. */
@Controller("initiatives")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class InitiativesController {
  constructor(@Inject(InitiativesUseCase) private readonly initiatives: InitiativesUseCase) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.initiatives.list(query, toUseCaseContext(req));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.initiatives.create(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  // Declared before `:id` so the literal path is not read as an id.
  @Get("staff-options")
  staffOptions(@Req() req: ContextAwareRequest) {
    return this.initiatives.staffOptions(toUseCaseContext(req));
  }

  @Get(":id")
  detail(@Param("id") id: string, @Req() req: ContextAwareRequest) {
    return this.initiatives.detail(id, toUseCaseContext(req));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.initiatives.update(id, body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }

  @Get(":id/history")
  history(@Param("id") id: string, @Req() req: ContextAwareRequest) {
    return this.initiatives.history(id, toUseCaseContext(req));
  }

  @Post(":id/complete")
  complete(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.transition("complete", id, body, req);
  }

  @Post(":id/reopen")
  reopen(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.transition("reopen", id, body, req);
  }

  @Post(":id/archive")
  archive(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.transition("archive", id, body, req);
  }

  @Post(":id/restore")
  restore(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.transition("restore", id, body, req);
  }

  private transition(
    command: InitiativeLifecycleCommand,
    id: string,
    body: unknown,
    req: ContextAwareRequest
  ) {
    return this.initiatives.transition(
      command,
      id,
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}

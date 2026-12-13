import {
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { ShiftsSettingsUseCase } from "../../application/shifts-settings.usecase";

/** Thin HTTP adapter for the workspace Shifts booking policy (publishers only). */
@Controller("shifts/settings")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class ShiftsSettingsController {
  constructor(@Inject(ShiftsSettingsUseCase) private readonly settings: ShiftsSettingsUseCase) {}

  @Get()
  get(@Req() req: ContextAwareRequest) {
    return this.settings.get(toUseCaseContext(req));
  }

  @Patch()
  update(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.settings.update(body, resolveIdempotencyKey(req), toUseCaseContext(req));
  }
}

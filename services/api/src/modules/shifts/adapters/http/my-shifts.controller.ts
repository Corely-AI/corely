import {
  Body,
  Controller,
  Get,
  Inject,
  Patch,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { resolveIdempotencyKey } from "../../../../shared/http/usecase-mappers";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { MyShiftsUseCase } from "../../application/my-shifts.usecase";
import { ShiftsSettingsUseCase } from "../../application/shifts-settings.usecase";

/** Thin HTTP adapter for staff self-service: own published shifts and notification choice. */
@Controller("shifts/me")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class MyShiftsController {
  constructor(
    @Inject(MyShiftsUseCase) private readonly shifts: MyShiftsUseCase,
    @Inject(ShiftsSettingsUseCase) private readonly settings: ShiftsSettingsUseCase
  ) {}

  @Get()
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.shifts.list(query, toUseCaseContext(req));
  }

  @Get("preferences")
  preferences(@Req() req: ContextAwareRequest) {
    return this.settings.myPreferences(toUseCaseContext(req));
  }

  @Patch("preferences")
  updatePreferences(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.settings.updateMyPreferences(
      body,
      resolveIdempotencyKey(req),
      toUseCaseContext(req)
    );
  }
}

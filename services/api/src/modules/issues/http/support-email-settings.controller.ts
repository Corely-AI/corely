import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Patch,
  Req,
  UseGuards,
} from "@nestjs/common";
import { UpdateSupportEmailSettingsSchema } from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { toHttpException } from "../../../shared/http/usecase-error.mapper";
import { SupportEmailRouting } from "../application/support-email/support-email-routing";

@Controller("support-email/settings")
@UseGuards(AuthGuard)
export class SupportEmailSettingsController {
  constructor(private readonly routing: SupportEmailRouting) {}

  @Get()
  @Header("Cache-Control", "no-store")
  async get(@Req() req: ContextAwareRequest) {
    try {
      return await this.routing.settings(toAuthenticatedWorkspaceContext(req));
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Patch()
  @Header("Cache-Control", "no-store")
  async update(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const input = UpdateSupportEmailSettingsSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Invalid support email settings update");
    }
    try {
      return await this.routing.update(toAuthenticatedWorkspaceContext(req), input.data);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}

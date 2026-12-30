import {
  ConfirmFinanceStatementSchema,
  FinanceStatementFileSchema,
  FinanceStatementSettingsSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Put,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toHttpException } from "../../../shared/http/usecase-error.mapper";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { FinanceStatementImportService } from "./finance-statement-import.service";

@Controller("finance/statement-import")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class FinanceStatementImportController {
  constructor(private readonly service: FinanceStatementImportService) {}

  @Get("settings")
  settings(@Req() req: ContextAwareRequest) {
    return this.run(() => this.service.configuration(this.actor(req)));
  }

  @Put("settings")
  configure(@Req() req: ContextAwareRequest, @Body() input: unknown) {
    return this.run(() =>
      this.service.configure(this.actor(req), FinanceStatementSettingsSchema.parse(input))
    );
  }

  @Post("preview")
  preview(@Req() req: ContextAwareRequest, @Body() input: unknown) {
    return this.run(() =>
      this.service.preview(this.actor(req), FinanceStatementFileSchema.parse(input))
    );
  }

  @Post("confirm")
  confirm(@Req() req: ContextAwareRequest, @Body() input: unknown) {
    return this.run(() =>
      this.service.confirm(this.actor(req), ConfirmFinanceStatementSchema.parse(input))
    );
  }

  private actor(req: ContextAwareRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    return { ...ctx, tenantId, workspaceId, userId };
  }

  private async run<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}

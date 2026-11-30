import { EnvService } from "@corely/config";
import {
  FinanceMcpApprovalIdSchema,
  FinanceMcpToolNames,
  type FinanceMcpDomainName,
} from "@corely/contracts";
import { AppError } from "@corely/domain";
import {
  BadRequestException,
  Body,
  Catch,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UseFilters,
  UseGuards,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { Response } from "express";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import type { FinanceMcpActor } from "../../application/finance-mcp-domain";
import { FinanceMcpService } from "../../application/finance-mcp.service";
import { financeBackofficeOrigin } from "../../application/backoffice-mcp-links";

@Catch()
export class FinanceMcpExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : error instanceof AppError
          ? error.status
          : 503;
    host
      .switchToHttp()
      .getResponse<Response>()
      .set("Cache-Control", "private, no-store")
      .set("Referrer-Policy", "no-referrer")
      .status(status)
      .json({ status, message: "The finance MCP request could not be completed." });
  }
}

@Controller("mcp-finance")
@UseFilters(FinanceMcpExceptionFilter)
@UseGuards(AuthGuard)
export class FinanceMcpController {
  constructor(
    @Inject(FinanceMcpService) private readonly finance: FinanceMcpService,
    @Inject(EnvService) private readonly env: EnvService
  ) {}

  @Get("tools/:domain")
  @Header("Cache-Control", "private, no-store")
  discover(@Param("domain") domain: string, @Req() req: ContextAwareRequest) {
    if (!Object.hasOwn(FinanceMcpToolNames, domain)) {
      throw new NotFoundException();
    }
    return this.finance.discover(
      this.actor(req),
      { transport: "browser" },
      domain as FinanceMcpDomainName
    );
  }

  @Post("tools/:name")
  @Header("Cache-Control", "private, no-store")
  @HttpCode(200)
  call(@Param("name") name: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.finance.call(name, body, this.actor(req, true), { transport: "browser" });
  }

  @Get("approvals/:id")
  @Header("Cache-Control", "private, no-store")
  view(@Param("id") id: string, @Req() req: ContextAwareRequest) {
    return this.finance.view(this.approvalId(id), this.actor(req));
  }

  @Post("approvals/:id/confirm")
  @Header("Cache-Control", "private, no-store")
  @HttpCode(200)
  confirm(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    this.requireEmpty(body);
    return this.finance.confirm(this.approvalId(id), this.actor(req, true));
  }

  @Post("approvals/:id/cancel")
  @Header("Cache-Control", "private, no-store")
  @HttpCode(200)
  cancel(@Param("id") id: string, @Body() body: unknown, @Req() req: ContextAwareRequest) {
    this.requireEmpty(body);
    return this.finance.cancel(this.approvalId(id), this.actor(req, true));
  }

  private actor(req: ContextAwareRequest, mutation = false): FinanceMcpActor {
    const expectedOrigin = financeBackofficeOrigin(this.env);
    if (
      ((mutation || req.headers.origin !== undefined) &&
        (!expectedOrigin || req.headers.origin !== expectedOrigin)) ||
      req.publicContext ||
      Object.keys(req.query).length > 0
    ) {
      throw new ForbiddenException();
    }
    const context = toAuthenticatedWorkspaceContext(req);
    const { tenantId, workspaceId, userId, surfaceId, tenantAdminRoleId } = context;
    if (!tenantId || !workspaceId || !userId || tenantAdminRoleId || surfaceId !== "platform") {
      throw new ForbiddenException();
    }
    return { ...context, tenantId, workspaceId, userId };
  }

  private approvalId(id: string) {
    const parsed = FinanceMcpApprovalIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new NotFoundException();
    }
    return parsed.data;
  }

  private requireEmpty(body: unknown) {
    if (
      body !== undefined &&
      (body === null ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        Object.keys(body).length > 0)
    ) {
      throw new BadRequestException();
    }
  }
}

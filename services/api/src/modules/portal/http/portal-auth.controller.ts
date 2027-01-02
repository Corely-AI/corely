import {
  Controller,
  Post,
  Body,
  Req,
  Res,
  BadRequestException,
  HttpCode,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { PortalSessionBindingSchema } from "@corely/contracts";
import { PortalRequestCodeUseCase } from "../application/use-cases/portal-request-code.usecase";
import { PortalVerifyCodeUseCase } from "../application/use-cases/portal-verify-code.usecase";
import { PortalRefreshUseCase } from "../application/use-cases/portal-refresh.usecase";
import { PortalLogoutUseCase } from "../application/use-cases/portal-logout.usecase";
import { PublicWorkspaceResolver } from "../../../shared/public";
import { PORTAL_REFRESH_TTL_DAYS } from "../application/portal-otp.utils";
import type { ContextAwareRequest } from "../../../shared/request-context";
import type { PortalSessionScope } from "../application/ports/portal-session.port";

const REFRESH_COOKIE_NAME = "portal_refresh_token";
type SessionBody = { refreshToken?: string; sessionId?: unknown; userId?: unknown };

function refreshCookieName(sessionId?: string) {
  return sessionId ? `${REFRESH_COOKIE_NAME}_${sessionId}` : REFRESH_COOKIE_NAME;
}

function setRefreshCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: PORTAL_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

@Controller("portal/auth")
export class PortalAuthController {
  private readonly logger = new Logger(PortalAuthController.name);

  constructor(
    private readonly requestCode: PortalRequestCodeUseCase,
    private readonly verifyCode: PortalVerifyCodeUseCase,
    private readonly refresh: PortalRefreshUseCase,
    private readonly logout: PortalLogoutUseCase,
    private readonly publicWorkspaceResolver: PublicWorkspaceResolver
  ) {}

  @Post("request-code")
  @HttpCode(HttpStatus.OK)
  async handleRequestCode(@Body() body: { email?: string }, @Req() req: Request) {
    if (!body.email || !body.email.includes("@")) {
      throw new BadRequestException("Valid email is required");
    }

    const { tenantId, workspaceId } = await this.resolveWorkspace(req);

    const result = await this.requestCode.execute({
      email: body.email,
      tenantId,
      workspaceId,
    });

    return result;
  }

  @Post("verify-code")
  @HttpCode(HttpStatus.OK)
  async handleVerifyCode(
    @Body() body: { email?: string; code?: string; scopedSession?: boolean },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ) {
    if (!body.email || !body.code) {
      throw new BadRequestException("Email and code are required");
    }

    if (!/^\d{6}$/.test(body.code)) {
      throw new BadRequestException("Code must be 6 digits");
    }

    const scoped = body.scopedSession === true;
    const { tenantId, workspaceId } = scoped
      ? await this.publicWorkspaceResolver.resolve(req as ContextAwareRequest)
      : await this.resolveWorkspace(req);

    try {
      const result = await this.verifyCode.execute({
        email: body.email,
        code: body.code,
        tenantId,
        workspaceId,
        userAgent: req.headers["user-agent"],
        ip: req.ip,
      });

      const sessionId = scoped ? result.sessionId : undefined;
      setRefreshCookie(res, refreshCookieName(sessionId), result.refreshToken);
      return {
        accessToken: result.accessToken,
        user: result.user,
        ...(sessionId ? { sessionId } : {}),
      };
    } catch (error: any) {
      if (error?.statusCode === 400 || error?.code === "INVALID_CODE") {
        throw new BadRequestException("Invalid or expired code");
      }
      throw error;
    }
  }

  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async handleRefresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: SessionBody = {}
  ) {
    const scope = await this.resolveSessionScope(req, body);
    const cookieName = refreshCookieName(scope?.sessionId);
    const refreshToken = req.cookies?.[cookieName] ?? (scope ? undefined : body.refreshToken);

    if (!refreshToken) {
      throw new BadRequestException("Refresh token is required");
    }

    try {
      const result = await this.refresh.execute({ refreshToken, scope });
      setRefreshCookie(res, cookieName, result.refreshToken);

      return {
        accessToken: result.accessToken,
        ...(scope ? { sessionId: scope.sessionId } : {}),
      };
    } catch (error: any) {
      if (error?.statusCode === 401) {
        if (!scope) {
          res.clearCookie(cookieName, { path: "/" });
        }
        throw new BadRequestException("Session expired, please log in again");
      }
      throw error;
    }
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  async handleLogout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: SessionBody = {}
  ) {
    const scope = await this.resolveSessionScope(req, body);
    const cookieName = refreshCookieName(scope?.sessionId);
    const refreshToken = req.cookies?.[cookieName] ?? (scope ? undefined : body.refreshToken);

    const result = refreshToken ? await this.logout.execute({ refreshToken, scope }) : undefined;
    if (!scope || result?.revoked) {
      res.clearCookie(cookieName, { path: "/" });
    }

    return { message: "Logged out" };
  }

  private async resolveSessionScope(
    req: Request,
    body: SessionBody
  ): Promise<PortalSessionScope | undefined> {
    if (body.sessionId === undefined && body.userId === undefined) {
      return undefined;
    }

    const binding = PortalSessionBindingSchema.safeParse(body);
    if (!binding.success) {
      throw new BadRequestException("Invalid portal session binding");
    }
    const { tenantId, workspaceId } = await this.publicWorkspaceResolver.resolve(
      req as ContextAwareRequest
    );
    const { sessionId, userId } = binding.data;
    return { tenantId, workspaceId, sessionId, userId };
  }

  private async resolveWorkspace(req: Request): Promise<{ tenantId: string; workspaceId: string }> {
    // Try to resolve from public workspace context (subdomain/path/header)
    try {
      const publicCtx = await this.publicWorkspaceResolver.resolve(req as any);
      return {
        tenantId: publicCtx.tenantId,
        workspaceId: publicCtx.workspaceId,
      };
    } catch {
      // Fallback to headers
      const tenantId = req.headers["x-tenant-id"] as string | undefined;
      const workspaceId = req.headers["x-workspace-id"] as string | undefined;

      if (!tenantId || !workspaceId) {
        throw new BadRequestException(
          "Workspace could not be resolved. Provide workspace context via URL or headers."
        );
      }

      return { tenantId, workspaceId };
    }
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { EnvService } from "@corely/config";
import {
  CompleteMailOAuthInputSchema,
  CompleteMailOAuthOutputSchema,
  ListMailOAuthProvidersOutputSchema,
  MAIL_OAUTH_PROVIDER_PARAM,
  MAIL_OAUTH_RESULT_PARAM,
  MAIL_OAUTH_RETURN_PATH,
  MAIL_OAUTH_TICKET_PARAM,
  MailOAuthProviderSchema,
  StartMailOAuthInputSchema,
  type MailOAuthProvider,
} from "@corely/contracts";
import {
  RbacGuard,
  RequireAnyPermission,
  RequirePermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { buildUseCaseContext, mapResultToHttp } from "../../../../shared/http/usecase-mappers";
import { StartMailOAuthUseCase } from "../../application/use-cases/start-mail-oauth.usecase";
import {
  CompleteMailOAuthUseCase,
  type MailOAuthCallbackOutput,
} from "../../application/use-cases/complete-mail-oauth.usecase";
import { DisconnectMailOAuthUseCase } from "../../application/use-cases/disconnect-mail-oauth.usecase";
import {
  MAIL_OAUTH_PROVIDER_PORT,
  type MailOAuthProviderPort,
} from "../../application/ports/mail-oauth.port";

function single(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Connects Gmail / Microsoft 365 accounts to CRM mail by signing in.
 *
 * The Backoffice authenticates with a bearer token, which a browser redirect cannot carry, so the
 * start route returns the consent URL and the page navigates to it. The provider then redirects to
 * the public callback, which checks the sealed state and returns the browser to CRM Email Settings
 * with either a result code or a sealed ticket (never tokens, codes or provider error text). The
 * page posts the ticket to the authenticated complete route together with the value only the
 * starting browser holds; only then is the code exchanged and the account stored.
 */
@Controller("integrations/oauth")
export class IntegrationsOauthController {
  private readonly logger = new Logger(IntegrationsOauthController.name);

  constructor(
    private readonly start: StartMailOAuthUseCase,
    private readonly complete: CompleteMailOAuthUseCase,
    private readonly disconnect: DisconnectMailOAuthUseCase,
    @Inject(MAIL_OAUTH_PROVIDER_PORT) private readonly providers: MailOAuthProviderPort,
    private readonly env: EnvService
  ) {}

  @Get("providers")
  @UseGuards(AuthGuard, RbacGuard)
  @RequireAnyPermission("settings.integrations.read", "settings.integrations.manage")
  listProviders() {
    return ListMailOAuthProvidersOutputSchema.parse({
      providers: MailOAuthProviderSchema.options.map((kind) => ({
        kind,
        configured: this.providers.isConfigured(kind),
      })),
    });
  }

  @Post("connections/:id/disconnect")
  @HttpCode(200)
  @UseGuards(AuthGuard, RbacGuard)
  @RequirePermission("settings.integrations.manage")
  async disconnectConnection(@Param("id") id: string, @Req() req: Request) {
    return mapResultToHttp(
      await this.disconnect.execute({ connectionId: id }, buildUseCaseContext(req))
    );
  }

  @Post(":provider/start")
  @HttpCode(200)
  @UseGuards(AuthGuard, RbacGuard)
  @RequirePermission("settings.integrations.manage")
  async startFlow(@Param("provider") provider: string, @Body() body: unknown, @Req() req: Request) {
    const kind = this.kind(provider);
    const input = StartMailOAuthInputSchema.parse(body ?? {});
    return mapResultToHttp(await this.start.execute({ ...input, kind }, buildUseCaseContext(req)));
  }

  @Post(":provider/complete")
  @HttpCode(200)
  @UseGuards(AuthGuard, RbacGuard)
  @RequirePermission("settings.integrations.manage")
  async completeFlow(
    @Param("provider") provider: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    const kind = this.kind(provider);
    const input = CompleteMailOAuthInputSchema.parse(body ?? {});
    const ctx = buildUseCaseContext(req);
    const outcome = await this.complete.complete(
      { kind, ...input },
      { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId }
    );
    return CompleteMailOAuthOutputSchema.parse({ ...outcome, provider: kind });
  }

  @Get(":provider/callback")
  callback(
    @Param("provider") provider: string,
    @Query() query: Record<string, unknown>,
    @Res() res: Response
  ) {
    const kind = this.kind(provider);
    let outcome: MailOAuthCallbackOutput;
    try {
      outcome = this.complete.callback({
        kind,
        state: single(query.state),
        code: single(query.code),
        error: single(query.error),
      });
    } catch (error) {
      this.logger.error(
        `Mail OAuth callback failed for ${kind}: ${error instanceof Error ? error.name : "error"}`
      );
      outcome = { result: "failed" };
    }
    this.finish(res, kind, outcome);
  }

  private finish(res: Response, kind: MailOAuthProvider, outcome: MailOAuthCallbackOutput) {
    // The callback URL held an authorization code: keep it out of caches and referrers.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const base = this.env.WEB_BASE_URL?.replace(/\/+$/, "");
    if (!base) {
      res.status(200).json({ ...outcome, provider: kind });
      return;
    }
    const target = new URL(base + MAIL_OAUTH_RETURN_PATH);
    if ("ticket" in outcome) {
      target.searchParams.set(MAIL_OAUTH_TICKET_PARAM, outcome.ticket);
    } else {
      target.searchParams.set(MAIL_OAUTH_RESULT_PARAM, outcome.result);
    }
    target.searchParams.set(MAIL_OAUTH_PROVIDER_PARAM, kind);
    res.redirect(303, target.toString());
  }

  private kind(provider: string): MailOAuthProvider {
    const parsed = MailOAuthProviderSchema.safeParse(provider);
    if (!parsed.success) {
      throw new NotFoundException("Unknown mail provider");
    }
    return parsed.data;
  }
}

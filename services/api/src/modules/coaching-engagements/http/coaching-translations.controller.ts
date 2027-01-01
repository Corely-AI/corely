import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  CoachingTranslationKeySchema,
  CoachingTranslationLocaleSchema,
  ReviewCoachingTranslationSchema,
  SuggestCoachingTranslationSchema,
} from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/public";
import { buildUseCaseContext } from "@/shared/http/usecase-mappers";
import type { ContextAwareRequest } from "@/shared/request-context";
import { Inject } from "@nestjs/common";
import { WORKSPACE_REPOSITORY_PORT, type WorkspaceRepositoryPort } from "../../workspaces/public";
import { CoachingTranslations } from "../application/coaching-translations";

@Controller("coaching-translations/:locale")
@UseGuards(AuthGuard, RbacGuard)
export class CoachingTranslationsController {
  constructor(
    private readonly translations: CoachingTranslations,
    private readonly env: EnvService,
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort
  ) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @RequirePermission("coaching.engagements.read")
  get(@Param("locale") locale: string, @Req() req: ContextAwareRequest) {
    return this.translations.workspace(this.resolve(req, locale).scope);
  }

  @Get("approved")
  @RequirePermission("coaching.engagements.read")
  async approved(@Param("locale") locale: string, @Req() req: ContextAwareRequest) {
    return { translations: await this.translations.approved(this.resolve(req, locale).scope) };
  }

  @Post("suggestions")
  @RequirePermission("coaching.engagements.read")
  async suggest(
    @Param("locale") locale: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { key, text } = SuggestCoachingTranslationSchema.parse(body);
    await this.translations.suggest(this.resolve(req, locale).scope, { key, text });
    return { saved: true };
  }

  @Post("suggestions/:suggestionId/review")
  @RequirePermission("coaching.engagements.manage")
  async review(
    @Param("locale") locale: string,
    @Param("suggestionId") suggestionId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope, userId } = this.resolve(req, locale);
    await this.translations.review(
      scope,
      suggestionId,
      ReviewCoachingTranslationSchema.parse(body),
      userId
    );
    return { saved: true };
  }

  @Delete("approved/:key")
  @RequirePermission("coaching.engagements.manage")
  async withdraw(
    @Param("locale") locale: string,
    @Param("key") key: string,
    @Req() req: ContextAwareRequest
  ) {
    const { scope, userId } = this.resolve(req, locale);
    await this.translations.withdraw(scope, CoachingTranslationKeySchema.parse(key), userId);
    return { saved: true };
  }

  @Post("link")
  @Header("Cache-Control", "no-store")
  @RequirePermission("coaching.engagements.manage")
  async createLink(@Param("locale") locale: string, @Req() req: ContextAwareRequest) {
    const { scope, userId } = this.resolve(req, locale);
    const workspace = await this.workspaces.getWorkspaceById(scope.tenantId, scope.workspaceId);
    if (!workspace?.slug || !this.env.WEB_BASE_URL) {
      throw new NotFoundException("This workspace has no public address.");
    }
    const url = new URL(
      `/w/${encodeURIComponent(workspace.slug)}/coaching-translations/${scope.locale}`,
      this.env.WEB_BASE_URL
    );
    // The fragment keeps the token out of server and proxy logs.
    url.hash = await this.translations.createLink(scope, userId);
    return { url: url.toString() };
  }

  @Delete("link")
  @RequirePermission("coaching.engagements.manage")
  async revokeLink(@Param("locale") locale: string, @Req() req: ContextAwareRequest) {
    const { scope, userId } = this.resolve(req, locale);
    await this.translations.revokeLink(scope, userId);
    return { saved: true };
  }

  private resolve(req: ContextAwareRequest, locale: string) {
    const { tenantId, workspaceId, userId } = buildUseCaseContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required.");
    }
    return {
      scope: { tenantId, workspaceId, locale: CoachingTranslationLocaleSchema.parse(locale) },
      userId,
    };
  }
}

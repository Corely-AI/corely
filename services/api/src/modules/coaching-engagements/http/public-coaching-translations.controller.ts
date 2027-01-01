import { Body, Controller, Get, Header, NotFoundException, Param, Post, Req } from "@nestjs/common";
import {
  CoachingTranslationLocaleSchema,
  OpenCoachingCommunityLinkSchema,
  SuggestCommunityTranslationSchema,
} from "@corely/contracts";
import { LegacyPublicBookingRateLimit } from "../../booking/public";
import {
  assertPublicModuleEnabled,
  getPublicWorkspaceMetadata,
  PublicWorkspaceRoute,
} from "../../../shared/public";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { CoachingTranslations } from "../application/coaching-translations";
import { PublicCoachingScopeQuery } from "../application/ports/public-coaching-scope-query.port";

/** Approved interface text and the contribution page. No client or workspace records. */
@Controller("public/coaching-translations/:locale")
@PublicWorkspaceRoute()
export class PublicCoachingTranslationsController {
  constructor(private readonly translations: CoachingTranslations) {}

  @Get()
  async approved(@Param("locale") locale: string, @Req() req: ContextAwareRequest) {
    return { translations: await this.translations.approved(this.resolve(req, locale)) };
  }

  @Post("open")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async open(
    @Param("locale") locale: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const scope = this.resolve(req, locale);
    const { token } = OpenCoachingCommunityLinkSchema.parse(body);
    return {
      locale: scope.locale,
      translations: await this.translations.openCommunity(scope, token),
    };
  }

  @Post("suggestions")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async suggest(
    @Param("locale") locale: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { token, key, text, contributorName } = SuggestCommunityTranslationSchema.parse(body);
    await this.translations.suggestFromCommunity(this.resolve(req, locale), token, {
      key,
      text,
      contributorName,
    });
    return { saved: true };
  }

  private resolve(req: ContextAwareRequest, locale: string) {
    const ctx = buildUseCaseContext(req);
    if (
      !ctx.tenantId ||
      !ctx.workspaceId ||
      !getPublicWorkspaceMetadata(ctx)?.workspaceSlug ||
      assertPublicModuleEnabled(ctx, "booking")
    ) {
      throw new NotFoundException();
    }
    return {
      tenantId: ctx.tenantId,
      workspaceId: ctx.workspaceId,
      locale: CoachingTranslationLocaleSchema.parse(locale),
    };
  }
}

/** Questionnaire links carry a session instead of a workspace address. */
@Controller("coaching/public/sessions/:sessionId/translations/:locale")
export class SessionCoachingTranslationsController {
  constructor(
    private readonly translations: CoachingTranslations,
    private readonly scopes: PublicCoachingScopeQuery
  ) {}

  @Get()
  async approved(@Param("sessionId") sessionId: string, @Param("locale") locale: string) {
    const scope = await this.scopes.findSessionScope(sessionId);
    if (!scope) {
      throw new NotFoundException();
    }
    return {
      translations: await this.translations.approved({
        ...scope,
        locale: CoachingTranslationLocaleSchema.parse(locale),
      }),
    };
  }
}

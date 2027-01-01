import {
  Body,
  Controller,
  Header,
  NotFoundException,
  Param,
  Post,
  Req,
  StreamableFile,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  AskCoachingHistorySchema,
  CoachingDocumentGrantSchema,
  DownloadCoachingDocumentSchema,
  RequestCoachingDocumentLinkSchema,
} from "@corely/contracts";
import { z } from "zod";
import { LegacyPublicBookingRateLimit } from "../../booking/public";
import {
  assertPublicModuleEnabled,
  getPublicWorkspaceMetadata,
  PublicWorkspaceRoute,
} from "../../../shared/public";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import { ClientCoachingAssistant } from "../application/client-coaching-assistant";
import { ClientDocumentBundle } from "../application/client-document-bundle";

const BookingId = z.string().uuid();

@Controller("public/coaching-documents/:engagementId")
@PublicWorkspaceRoute()
export class ClientDocumentBundleController {
  constructor(
    private readonly documents: ClientDocumentBundle,
    private readonly assistant: ClientCoachingAssistant,
    private readonly env: EnvService
  ) {}

  @Post("request-link")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async requestLink(
    @Param("engagementId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope, slug } = this.resolve(req, id);
    if (!this.env.WEB_BASE_URL) {
      throw new NotFoundException();
    }
    const url = new URL(
      "/w/" + encodeURIComponent(slug) + "/coaching-documents/" + scope.engagementId,
      this.env.WEB_BASE_URL
    );
    await this.documents.sendLink(scope, RequestCoachingDocumentLinkSchema.parse(body).email, url);
    return { sent: true };
  }

  @Post("list")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async list(
    @Param("engagementId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope } = this.resolve(req, id);
    const { token } = CoachingDocumentGrantSchema.parse(body);
    const [documents, assistant] = await Promise.all([
      this.documents.list(scope, token),
      this.assistant.available(scope, token),
    ]);
    return { documents, assistant };
  }

  @Post("ask")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async ask(
    @Param("engagementId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope } = this.resolve(req, id);
    const { token, question } = AskCoachingHistorySchema.parse(body);
    return this.assistant.ask(scope, token, question);
  }

  @Post("download")
  @Header("Cache-Control", "no-store")
  @LegacyPublicBookingRateLimit()
  async download(
    @Param("engagementId") id: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { scope } = this.resolve(req, id);
    const { kind, token } = DownloadCoachingDocumentSchema.parse(body);
    const { bytes, filename } = await this.documents.download(scope, token, kind);
    return new StreamableFile(Buffer.from(bytes), {
      type: "application/pdf",
      disposition: 'attachment; filename="' + filename + '"',
    });
  }

  private resolve(req: ContextAwareRequest, id: string) {
    const ctx = buildUseCaseContext(req);
    const meta = getPublicWorkspaceMetadata(ctx);
    if (
      !ctx.tenantId ||
      !ctx.workspaceId ||
      !meta?.workspaceSlug ||
      assertPublicModuleEnabled(ctx, "booking")
    ) {
      throw new NotFoundException();
    }
    return {
      scope: {
        tenantId: ctx.tenantId,
        workspaceId: ctx.workspaceId,
        engagementId: BookingId.parse(id),
      },
      slug: meta.workspaceSlug,
    };
  }
}

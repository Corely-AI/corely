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
import { z } from "zod";
import { LegacyPublicBookingRateLimit } from "../../booking/public";
import {
  assertPublicModuleEnabled,
  getPublicWorkspaceMetadata,
  PublicWorkspaceRoute,
} from "../../../shared/public";
import type { ContextAwareRequest } from "../../../shared/request-context";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import { ClientDocumentBundle } from "../application/client-document-bundle";

const BookingId = z.string().uuid();
const RequestLink = z.object({ email: z.string().trim().email().max(254) });
const Grant = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/) });
const Download = Grant.extend({
  kind: z.enum(["bundle", "invoice", "agreement", "preparation", "debrief"]),
});

@Controller("public/coaching-documents/:engagementId")
@PublicWorkspaceRoute()
export class ClientDocumentBundleController {
  constructor(
    private readonly documents: ClientDocumentBundle,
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
    await this.documents.sendLink(scope, RequestLink.parse(body).email, url);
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
    return { documents: await this.documents.list(scope, Grant.parse(body).token) };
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
    const { kind, token } = Download.parse(body);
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

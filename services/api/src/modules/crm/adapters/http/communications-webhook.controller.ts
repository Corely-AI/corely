import {
  Body,
  Controller,
  Post,
  Param,
  Query,
  Req,
  UseGuards,
  UnauthorizedException,
  BadRequestException,
  ForbiddenException,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Resend } from "resend";
import { EnvService } from "@corely/config";
import { CommunicationWebhookInputSchema } from "@corely/contracts";
import { IntegrationConnectionResolverService } from "../../../integrations";
import { TenantEntitlementService } from "../../../platform/public";
import { CrmApplication } from "../../application/crm.application";
import { buildUseCaseContext, mapResultToHttp } from "../../../../shared/http/usecase-mappers";
import { CrmServiceTokenGuard } from "./crm-service-token.guard";
@Controller("webhooks")
export class CommunicationsWebhookController {
  private readonly verifier = new Resend("webhook-verification-only");
  constructor(
    private readonly app: CrmApplication,
    private readonly connections: IntegrationConnectionResolverService,
    private readonly env: EnvService,
    private readonly entitlements: TenantEntitlementService
  ) {}
  @Post("resend/inbound")
  async ingestResendInbound(
    @Body() _body: unknown,
    @Req() req: RawBodyRequest<Request>,
    @Query("tenantId") hint?: string
  ) {
    const payload = this.verify(req);
    if (payload.type !== "email.received") {
      throw new BadRequestException("Unsupported inbound event");
    }
    const recipients = this.recipients(payload);
    const tenantId = await this.connections.resolveResendWebhookTenant(recipients);
    if (!tenantId) {
      throw new BadRequestException("No unique active recipient connection was found");
    }
    const selectors = [
      hint,
      req.header("x-tenant-id"),
      req.header("x-corely-tenant-id"),
      payload.tenantId,
    ];
    if (selectors.some((value) => value !== undefined && value !== tenantId)) {
      throw new ForbiddenException("Tenant selector conflicts with the verified recipient");
    }
    await this.enabled(tenantId);
    mapResultToHttp(
      await this.app.processResendInboundEmail.execute(
        { tenantId, payload },
        { tenantId, correlationId: req.header("x-correlation-id") }
      )
    );
    return { ok: true };
  }
  @Post(":providerKey/:channelKey")
  @UseGuards(CrmServiceTokenGuard)
  async ingest(
    @Param("providerKey") providerKey: string,
    @Param("channelKey") channelKey: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    if (providerKey.startsWith("crm-mail-")) {
      throw new BadRequestException("Use the mailbox provider webhook");
    }
    const ctx = buildUseCaseContext(req);
    const input = CommunicationWebhookInputSchema.parse({
      ...(body as Record<string, unknown>),
      providerKey,
      channelKey,
      tenantId: ctx.tenantId,
    });
    await this.enabled(ctx.tenantId);
    mapResultToHttp(await this.app.processCommunicationWebhook.execute(input, ctx));
    return { ok: true };
  }
  private async enabled(tenantId: string) {
    if (!(await this.entitlements.isAppEnabled(tenantId, "crm"))) {
      throw new ForbiddenException("CRM is disabled");
    }
  }
  private verify(req: RawBodyRequest<Request>) {
    const secret = this.env.RESEND_WEBHOOK_SECRET;
    if (!secret) {
      throw new UnauthorizedException("Resend webhook verification is unavailable");
    }
    const id = req.header("svix-id"),
      timestamp = req.header("svix-timestamp"),
      signature = req.header("svix-signature");
    if (!id || !timestamp || !signature || !req.rawBody) {
      throw new UnauthorizedException("Signed raw webhook input is required");
    }
    try {
      return z.record(z.unknown()).parse(
        this.verifier.webhooks.verify({
          payload: req.rawBody.toString("utf8"),
          headers: { id, timestamp, signature },
          webhookSecret: secret,
        })
      );
    } catch {
      throw new UnauthorizedException("Invalid Resend webhook signature");
    }
  }
  private recipients(payload: Record<string, unknown>) {
    const data = this.record(payload.data),
      envelope = this.record(payload.envelope),
      nested = this.record(data.envelope);
    const emails: string[] = [];
    let visited = 0;
    const add = (value: unknown, depth = 0): void => {
      if (depth > 4 || ++visited > 500) {
        throw new BadRequestException("Invalid recipient structure");
      }
      if (typeof value === "string") {
        if (value.length > 32768) {
          throw new BadRequestException("Recipient text is too long");
        }
        const parts = value.split(/[<>\s,;]+/);
        emails.push(
          ...parts.filter(
            (part) => part.length <= 320 && /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(part)
          )
        );
      } else if (Array.isArray(value)) {
        value.forEach((item) => add(item, depth + 1));
      } else if (value && typeof value === "object") {
        const item = this.record(value);
        add(item.email ?? item.address, depth + 1);
      }
      if (emails.length > 100) {
        throw new BadRequestException("Too many webhook recipients");
      }
    };
    [data.to, payload.to, nested.to, envelope.to].forEach((value) => add(value));
    return [...new Set(emails.map((value) => value.toLowerCase()))];
  }
  private record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}

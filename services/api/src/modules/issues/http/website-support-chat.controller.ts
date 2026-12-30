import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Header,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { WebsiteSupportChatRequestSchema } from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import { randomBytes, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { WebsiteApplication } from "../../website";
import {
  CustomerChannelConversations,
  type CustomerChannelPrincipal,
} from "../application/support/customer-channel-conversations";
import { supportId } from "../application/support/support-projection";

const sessionDuration = 7 * 24 * 60 * 60_000;
const windowMs = 60_000;
const sessionRecord = z.object({
  subjectId: z.string().uuid(),
  expiresAt: z.number(),
  origin: z.string(),
});
type SiteScope = { tenantId: string; workspaceId: string; siteId: string };

@Controller("public/support-chat")
export class WebsiteSupportChatController {
  private readonly rates = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly website: WebsiteApplication,
    private readonly channels: CustomerChannelConversations,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort
  ) {}

  @Post()
  @Header("Cache-Control", "private, no-store")
  async request(
    @Body() raw: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ) {
    const parsed = WebsiteSupportChatRequestSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException("Check the chat request");
    const input = parsed.data;
    const origin = this.origin(req);
    const peer = req.ip ?? req.socket.remoteAddress ?? "unknown";
    // Protect the resolver without charging a site's new-session quota to other sites.
    this.limit(supportId([origin.hostname, peer, "resolve"]), 2400);
    const site = await this.website.resolvePublicPage.resolveSupportChatScope(
      origin.hostname,
      input.path,
      input.siteId,
      input.locale
    );
    if (!site) throw new NotFoundException("Support chat is unavailable");
    const scope = {
      tenantId: site.tenantId,
      workspaceId: site.workspaceId,
      channel: "WEB_CHAT" as const,
      siteId: site.siteId,
    };
    if (!(await this.channels.matchesWebsiteSite(scope, site.siteId))) {
      if (input.action === "status") return { accepting: false, returning: false };
      throw new NotFoundException("Support chat is unavailable");
    }
    const cookie = "corely_support_chat_" + supportId([site.workspaceId, site.siteId]).slice(0, 16);
    const token = req.cookies?.[cookie];
    const record = await this.session(site, origin.origin, token);
    const siteKey = [site.tenantId, site.workspaceId, site.siteId];
    if (record) {
      this.limit(supportId([...siteKey, record.subjectId, "session"]), 90);
    } else {
      this.limit(supportId([...siteKey, peer, "preview"]), 180);
    }
    const accepting = await this.channels.available(scope);
    if (input.action === "status") return { accepting, returning: Boolean(record) };
    if (input.action === "open") {
      if (!accepting && !record) throw new NotFoundException("Support chat is unavailable");
      if (!record) {
        this.limit(supportId([...siteKey, peer, "new-session"]), 20);
        const created = randomBytes(32).toString("base64url");
        await this.kv.set({
          ...this.key(site, created),
          value: {
            subjectId: randomUUID(),
            origin: origin.origin,
            expiresAt: Date.now() + sessionDuration,
          },
        });
        res.cookie(cookie, created, {
          httpOnly: true,
          secure: origin.protocol === "https:",
          sameSite: "strict",
          path: "/api/support-chat",
          maxAge: sessionDuration,
        });
      }
      return { accepting, returning: true };
    }
    if (!record) throw new ForbiddenException("The chat session expired");
    const actor: CustomerChannelPrincipal = { ...scope, subjectId: record.subjectId };
    if (input.action === "start" || input.action === "follow-up") {
      this.limit(supportId([...siteKey, record.subjectId, "write"]), 8);
    }
    switch (input.action) {
      case "start":
        return this.channels.start(actor, input.message);
      case "list":
        return this.channels.list(actor, input.page);
      case "read":
        return this.channels.read(actor, input.threadId, input.page);
      case "follow-up":
        return this.channels.followUp(actor, input.threadId, input.message);
      case "screenshot":
        return this.channels.attachment(actor, input.threadId, input.attachmentId);
    }
  }

  private origin(req: Request) {
    try {
      const supplied = req.get("origin");
      const url = new URL(supplied ?? "");
      const local = ["127.0.0.1", "localhost"].includes(url.hostname);
      if (
        supplied === url.origin &&
        (url.protocol === "https:" ||
          (local && url.protocol === "http:" && process.env.NODE_ENV !== "production"))
      ) {
        return url;
      }
    } catch {
      // Use the same response for missing and invalid origins.
    }
    throw new ForbiddenException("Support chat requires a website origin");
  }

  private async session(site: SiteScope, origin: string, token: unknown) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = await this.kv.get(this.key(site, token));
    const parsed = sessionRecord.safeParse(row?.value);
    if (!parsed.success || parsed.data.origin !== origin || parsed.data.expiresAt <= Date.now())
      return null;
    return parsed.data;
  }

  private key(site: SiteScope, token: string) {
    return {
      tenantId: site.tenantId,
      moduleId: "issues",
      scope: "workspace:" + site.workspaceId + ":website-chat:" + site.siteId,
      key: supportId([token]),
    };
  }

  private limit(key: string, maximum: number) {
    const now = Date.now();
    if (this.rates.size >= 4096) {
      for (const [bucket, state] of this.rates) {
        if (state.until <= now) this.rates.delete(bucket);
      }
      if (this.rates.size >= 4096 && !this.rates.has(key)) {
        throw new HttpException(
          "Support chat is busy. Try again shortly.",
          HttpStatus.TOO_MANY_REQUESTS
        );
      }
    }
    const previous = this.rates.get(key);
    const state = previous && previous.until > now ? previous : { count: 0, until: now + windowMs };
    if (state.count >= maximum)
      throw new HttpException("Try again in a minute.", HttpStatus.TOO_MANY_REQUESTS);
    state.count += 1;
    this.rates.set(key, state);
  }
}

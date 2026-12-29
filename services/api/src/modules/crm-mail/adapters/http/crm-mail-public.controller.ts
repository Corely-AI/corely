import {
  Controller,
  Get,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Resend } from "resend";
import { EnvService } from "@corely/config";
import { MailAudienceEventsService } from "../../application/services/mail-audience-events.service";

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1f2937}
button{font:inherit;padding:.6rem 1.2rem;border-radius:.4rem;border:0;background:#111827;color:#fff;cursor:pointer}</style>
</head><body><h1>${title}</h1>${body}</body></html>`;

/**
 * Unauthenticated CRM mail endpoints: the unsubscribe page behind the link in every batch
 * message (and its RFC 8058 one-click POST), and the signed Resend delivery webhook.
 */
@Controller("crm-mail")
export class CrmMailPublicController {
  private readonly logger = new Logger(CrmMailPublicController.name);
  private readonly verifier = new Resend("webhook-verification-only");

  constructor(
    private readonly events: MailAudienceEventsService,
    private readonly env: EnvService
  ) {}

  private html(res: Response, status: number, title: string, body: string) {
    res
      .status(status)
      .setHeader("Cache-Control", "no-store")
      .setHeader("Referrer-Policy", "no-referrer")
      .type("html")
      .send(page(title, body));
  }

  /** Shows a confirmation button; link scanners that only GET never unsubscribe anyone. */
  @Get("unsubscribe")
  confirm(@Query("token") token: string | undefined, @Res() res: Response) {
    if (!token || !this.events.canUnsubscribe(token)) {
      return this.html(
        res,
        HttpStatus.BAD_REQUEST,
        "Link not valid",
        "<p>This unsubscribe link is not valid.</p>"
      );
    }
    return this.html(
      res,
      HttpStatus.OK,
      "Unsubscribe",
      `<p>Stop receiving these emails?</p><form method="post"><button type="submit">Unsubscribe</button></form>`
    );
  }

  /** The confirmation form and mail clients' one-click unsubscribe both post here. */
  @Post("unsubscribe")
  async unsubscribe(@Query("token") token: string | undefined, @Res() res: Response) {
    const result = token ? await this.events.unsubscribe(token) : "invalid";
    if (result === "invalid") {
      return this.html(
        res,
        HttpStatus.BAD_REQUEST,
        "Link not valid",
        "<p>This unsubscribe link is not valid.</p>"
      );
    }
    return this.html(
      res,
      HttpStatus.OK,
      "You are unsubscribed",
      "<p>You will not receive these emails any more.</p>"
    );
  }

  @Post("webhooks/resend")
  async resend(@Req() req: RawBodyRequest<Request>, @Res() res: Response) {
    const secret = this.env.RESEND_WEBHOOK_SECRET;
    if (!secret) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: "Delivery events are unavailable" });
      return;
    }
    const id = req.header("svix-id"),
      timestamp = req.header("svix-timestamp"),
      signature = req.header("svix-signature");
    if (!id || !timestamp || !signature || !req.rawBody) {
      res.status(HttpStatus.BAD_REQUEST).json({ error: "Signed raw webhook input is required" });
      return;
    }
    let event: unknown;
    try {
      event = this.verifier.webhooks.verify({
        payload: req.rawBody.toString("utf8"),
        headers: { id, timestamp, signature },
        webhookSecret: secret,
      });
    } catch {
      res.status(HttpStatus.UNAUTHORIZED).json({ error: "Webhook verification failed" });
      return;
    }
    try {
      const result = await this.events.recordResendEvent(event, id);
      res.status(HttpStatus.OK).json({ received: true, result });
    } catch (error) {
      this.logger.error("Could not record a CRM mail delivery event", error);
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: "Delivery event update failed" });
    }
  }
}

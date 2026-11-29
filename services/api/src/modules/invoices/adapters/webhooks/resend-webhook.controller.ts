import {
  Controller,
  Post,
  Req,
  Res,
  HttpStatus,
  Logger,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { Resend } from "resend";
import { PrismaInvoiceEmailDeliveryAdapter } from "@corely/data";
import type { InvoiceEmailDeliveryStatus } from "@corely/kernel";
import { z } from "zod";

const relevantEvents = {
  "email.delivered": "DELIVERED",
  "email.bounced": "BOUNCED",
  "email.complained": "BOUNCED",
  "email.delivery_delayed": "DELAYED",
  "email.failed": "FAILED",
} satisfies Record<string, InvoiceEmailDeliveryStatus>;

const webhookEventSchema = z.object({
  type: z.string(),
  data: z.object({ email_id: z.string().min(1), to: z.array(z.string().min(1)).min(1) }),
});

@Controller("webhooks/resend")
export class ResendWebhookController {
  private readonly logger = new Logger(ResendWebhookController.name);
  private readonly webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  private readonly resend = process.env.RESEND_API_KEY
    ? new Resend(process.env.RESEND_API_KEY)
    : null;

  constructor(private readonly deliveryRepo: PrismaInvoiceEmailDeliveryAdapter) {}

  @Post()
  async handleWebhook(@Req() req: RawBodyRequest<Request>, @Res() res: Response): Promise<void> {
    const { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature } = req.headers;
    if (typeof id !== "string" || typeof timestamp !== "string" || typeof signature !== "string") {
      res.status(HttpStatus.BAD_REQUEST).json({ error: "Missing Svix headers" });
      return;
    }

    const payload = req.rawBody?.toString("utf-8");
    if (!payload) {
      res.status(HttpStatus.BAD_REQUEST).json({ error: "Missing request body" });
      return;
    }

    if (!this.webhookSecret || !this.resend) {
      res
        .status(HttpStatus.SERVICE_UNAVAILABLE)
        .json({ error: "Delivery callbacks are unavailable" });
      return;
    }

    let event: unknown;
    try {
      event = this.resend.webhooks.verify({
        payload,
        headers: { id, timestamp, signature },
        webhookSecret: this.webhookSecret,
      });
    } catch {
      res.status(HttpStatus.UNAUTHORIZED).json({ error: "Webhook verification failed" });
      return;
    }

    const parsed = webhookEventSchema.safeParse(event);
    if (!parsed.success) {
      res.status(HttpStatus.OK).json({ received: true });
      return;
    }

    const { type, data } = parsed.data;
    if (Object.hasOwn(relevantEvents, type)) {
      const status = relevantEvents[type as keyof typeof relevantEvents];
      try {
        for (const to of data.to) {
          await this.deliveryRepo.updateStatusByProviderMessageId(data.email_id, status, { to });
        }
      } catch (error) {
        this.logger.error("Could not persist invoice email delivery status", error);
        res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: "Delivery status update failed" });
        return;
      }
    }

    res.status(HttpStatus.OK).json({ received: true });
  }
}

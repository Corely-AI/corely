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
import { RecordInvoiceDeliveryCallbackUseCase } from "../../application/use-cases/record-invoice-delivery-callback.usecase";

@Controller("webhooks/resend")
export class ResendWebhookController {
  private readonly logger = new Logger(ResendWebhookController.name);
  private readonly webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  private readonly resend = process.env.RESEND_API_KEY
    ? new Resend(process.env.RESEND_API_KEY)
    : null;

  constructor(private readonly recordDeliveryCallback: RecordInvoiceDeliveryCallbackUseCase) {}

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

    try {
      if ((await this.recordDeliveryCallback.execute(event)) === "retry") {
        res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: "Delivery status not ready" });
        return;
      }
    } catch (error) {
      this.logger.error("Could not persist invoice email delivery status", error);
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ error: "Delivery status update failed" });
      return;
    }

    res.status(HttpStatus.OK).json({ received: true });
  }
}

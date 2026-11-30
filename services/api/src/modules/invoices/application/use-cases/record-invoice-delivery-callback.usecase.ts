import {
  INVOICE_DELIVERY_CALLBACK_TAG,
  type InvoiceEmailDeliveryRepoPort,
  type InvoiceEmailDeliveryStatus,
} from "@corely/kernel";
import { z } from "zod";

const deliveryStatuses = {
  "email.delivered": "DELIVERED",
  "email.bounced": "BOUNCED",
  "email.complained": "BOUNCED",
  "email.delivery_delayed": "DELAYED",
  "email.failed": "FAILED",
} satisfies Record<string, InvoiceEmailDeliveryStatus>;

const callbackSchema = z.object({
  type: z.string(),
  data: z.object({
    email_id: z.string().min(1),
    to: z.array(z.string().min(1)).min(1),
    tags: z
      .object({ [INVOICE_DELIVERY_CALLBACK_TAG]: z.string().max(256).optional() })
      .nullish()
      .catch(undefined),
  }),
});

export class RecordInvoiceDeliveryCallbackUseCase {
  constructor(
    private readonly deliveries: Pick<
      InvoiceEmailDeliveryRepoPort,
      "hasUnlinkedResendDelivery" | "updateStatusByProviderMessageId"
    >
  ) {}

  async execute(verifiedEvent: unknown): Promise<"received" | "retry"> {
    const parsed = callbackSchema.safeParse(verifiedEvent);
    if (!parsed.success || !Object.hasOwn(deliveryStatuses, parsed.data.type)) {
      return "received";
    }

    const { type, data } = parsed.data;
    const status = deliveryStatuses[type as keyof typeof deliveryStatuses];
    const deliveryId = data.tags?.[INVOICE_DELIVERY_CALLBACK_TAG];
    for (const to of data.to) {
      // Check before the update so the callback cannot miss an ID linked
      // between the lookup and the status write.
      if (deliveryId && (await this.deliveries.hasUnlinkedResendDelivery(deliveryId, to))) {
        return "retry";
      }
      await this.deliveries.updateStatusByProviderMessageId(data.email_id, status, { to });
    }
    return "received";
  }
}

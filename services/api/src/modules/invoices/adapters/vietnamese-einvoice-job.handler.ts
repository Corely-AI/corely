import { Injectable } from "@nestjs/common";
import {
  VIETNAMESE_EINVOICE_JOB,
  VietnameseEInvoiceJobSchema,
} from "../application/services/vietnamese-einvoice-workflow.service";
import { VietnameseEInvoiceWorkerService } from "../application/services/vietnamese-einvoice-worker.service";

@Injectable()
export class VietnameseEInvoiceJobHandler {
  readonly eventType = VIETNAMESE_EINVOICE_JOB;

  constructor(private readonly worker: VietnameseEInvoiceWorkerService) {}

  async handle(event: { tenantId: string; payload: unknown }) {
    const parsed = VietnameseEInvoiceJobSchema.safeParse(event.payload);
    if (!parsed.success || !event.tenantId) {
      return;
    }
    const { workspaceId, invoiceId, action } = parsed.data;
    await this.worker.process({ tenantId: event.tenantId, workspaceId, invoiceId }, action);
  }
}

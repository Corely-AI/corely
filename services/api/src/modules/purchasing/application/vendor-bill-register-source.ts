import { Injectable } from "@nestjs/common";
import type {
  RegisterActor,
  RegisterFacts,
  RegisterSourceReader,
} from "../../integrations/public/register-source";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";

@Injectable()
export class VendorBillRegisterSource implements RegisterSourceReader {
  readonly kind = "vendor-bill";

  constructor(private readonly bills: PrismaVendorBillRepository) {}

  async read(actor: RegisterActor, id: string): Promise<RegisterFacts | null> {
    const bill = await this.bills.findById(actor.tenantId, id, actor.workspaceId);
    if (
      !bill ||
      bill.workspaceId !== actor.workspaceId ||
      !bill.approvedAt ||
      !bill.currency ||
      !["APPROVED", "POSTED", "PARTIALLY_PAID", "PAID"].includes(bill.status)
    )
      return null;
    return {
      identity: bill.approvedAt.toISOString(),
      type: "Invoice",
      category: "Purchasing",
      reference: bill.billNumber ?? bill.internalBillRef ?? bill.id,
      received: bill.createdAt.toISOString().slice(0, 10),
      minor: bill.totals.totalCents,
      scale: bill.amountScale ?? 2,
      currency: bill.currency,
      status: bill.status === "PAID" ? "paid" : bill.postedJournalEntryId ? "posted" : "approved",
      path: `/purchasing/vendor-bills/${encodeURIComponent(id)}`,
    };
  }
}

import { z } from "zod";
import {
  DriveFilingJobIdSchema,
  DriveFilingSourceSchema,
  ExpenseClaimEventPayloadSchema,
} from "@corely/contracts";
import {
  DRIVE_FILE_REQUESTED,
  GoogleDriveFilingService,
} from "../../../../integrations/application/google-drive-filing.service";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const delivery = z.object({
  workspaceId: z.string().min(1),
  id: DriveFilingJobIdSchema,
  source: DriveFilingSourceSchema,
});
const expenseChange = z.object({
  entityId: z.string().min(1),
  workspaceId: z.string().min(1).optional(),
  newStatus: z.string(),
});
const billApproval = z.object({
  workspaceId: z.string().min(1),
  vendorBillId: z.string().min(1),
});

export function driveFilingHandlers(filing: GoogleDriveFilingService): EventHandler[] {
  const handlers: Record<string, (event: OutboxEvent) => Promise<void>> = {
    [DRIVE_FILE_REQUESTED]: async (event) => {
      const { workspaceId, source, id } = delivery.parse(event.payload);
      await filing.deliver({ tenantId: event.tenantId, workspaceId }, source, id);
    },
    "expenses.claim.approved": async (event) => {
      const { workspaceId, claimId, version } = ExpenseClaimEventPayloadSchema.parse(event.payload);
      await filing.automatic(
        { tenantId: event.tenantId, workspaceId },
        { kind: "expense-claim", id: claimId },
        event.createdAt,
        version
      );
    },
    "expense.status_changed": async (event) => {
      const { workspaceId, entityId, newStatus } = expenseChange.parse(event.payload);
      if (workspaceId && newStatus === "APPROVED") {
        await filing.automatic(
          { tenantId: event.tenantId, workspaceId },
          { kind: "expense", id: entityId },
          event.createdAt
        );
      }
    },
  };
  const approveBill = async (event: OutboxEvent) => {
    const { workspaceId, vendorBillId } = billApproval.parse(event.payload);
    await filing.automatic(
      { tenantId: event.tenantId, workspaceId },
      { kind: "vendor-bill", id: vendorBillId },
      event.createdAt
    );
  };
  return Object.entries({
    ...handlers,
    "purchasing.bill.approved": approveBill,
    "purchasing.bill.review-approve": approveBill,
  }).map(([eventType, handle]) => ({
    eventType,
    async handle(event) {
      try {
        await handle(event);
      } catch (error) {
        if (error instanceof z.ZodError) {
          throw Object.assign(new Error("Invalid Drive filing event"), { permanent: true });
        }
        throw error;
      }
    },
  }));
}

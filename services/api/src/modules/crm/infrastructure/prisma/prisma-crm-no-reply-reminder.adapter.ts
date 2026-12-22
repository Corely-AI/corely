import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { CrmWorkspaceScope } from "../../application/ports/crm-audience.port";
import type {
  CrmNoReplyCancellation,
  CrmNoReplyReminder,
  CrmNoReplyReminderPort,
} from "../../application/ports/crm-no-reply-reminder.port";

@Injectable()
export class PrismaCrmNoReplyReminderAdapter implements CrmNoReplyReminderPort {
  constructor(private readonly prisma: PrismaService) {}

  async lock(tenantId: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${"crm.no-reply-reminder:" + tenantId}, 0))::text
    `;
  }

  find(scope: CrmWorkspaceScope, leadId: string, tx: TransactionContext) {
    return getPrismaClient(this.prisma, tx).crmNoReplyReminder.findUnique({
      where: { tenantId_workspaceId_leadId: { ...scope, leadId } },
    });
  }

  async save(reminder: CrmNoReplyReminder, tx: TransactionContext) {
    const { tenantId, workspaceId, leadId, ...state } = reminder;
    await getPrismaClient(this.prisma, tx).crmNoReplyReminder.upsert({
      where: { tenantId_workspaceId_leadId: { tenantId, workspaceId, leadId } },
      create: reminder,
      update: state,
    });
  }

  async cancelPending(
    tenantId: string,
    cancellation: CrmNoReplyCancellation,
    tx: TransactionContext
  ) {
    const { reason, ...match } = cancellation;
    const where =
      "receivedAt" in match
        ? {
            workspaceId: match.workspaceId,
            leadId: match.leadId,
            sentAt: { lte: match.receivedAt },
          }
        : match;
    await getPrismaClient(this.prisma, tx).crmNoReplyReminder.updateMany({
      where: { tenantId, status: "PENDING", ...where },
      data: { status: "CANCELED", cancelReason: reason },
    });
  }
}

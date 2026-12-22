import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { CrmWorkspaceScope } from "../../application/ports/crm-audience.port";
import type {
  CrmNoReplyCancellation,
  CrmNoReplyReminder,
  CrmNoReplyReminderPort,
} from "../../application/ports/crm-no-reply-reminder.port";

@Injectable()
export class PrismaCrmNoReplyReminderAdapter implements CrmNoReplyReminderPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort
  ) {}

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

  private scanScope({ tenantId, workspaceId }: CrmWorkspaceScope) {
    return { tenantId, moduleId: "crm", scope: JSON.stringify(["no-reply-scan:v1", workspaceId]) };
  }

  async preserveCompletedScan(reminder: CrmNoReplyReminder, tx: TransactionContext) {
    const activity = await getPrismaClient(this.prisma, tx).activity.findFirst({
      where: {
        id: reminder.activityId,
        leadId: reminder.leadId,
        tenantId: reminder.tenantId,
        outreachWorkspaceId: reminder.workspaceId,
        direction: "OUTBOUND",
        providerKey: "crm-mail-outreach",
        metadata: { path: ["crmOutreachMessageId"], equals: reminder.messageId },
      },
      select: { id: true },
    });
    if (activity) {
      await this.kv.set(
        { ...this.scanScope(reminder), key: activity.id, value: reminder.recipient },
        tx
      );
    }
  }

  async completedScanRecipients(scope: CrmWorkspaceScope, activityIds: string[]) {
    if (!activityIds.length) return new Map<string, string>();
    const rows = await this.kv.list({ ...this.scanScope(scope), keys: activityIds });
    return new Map(
      rows.flatMap(({ key, value }) => (typeof value === "string" ? [[key, value] as const] : []))
    );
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

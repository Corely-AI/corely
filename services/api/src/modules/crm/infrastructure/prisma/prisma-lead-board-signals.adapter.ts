import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import type {
  LeadBoardActivity,
  LeadBoardSignalsPort,
} from "../../application/ports/lead-board-signals.port";

@Injectable()
export class PrismaLeadBoardSignalsAdapter implements LeadBoardSignalsPort {
  constructor(private readonly prisma: PrismaService) {}

  followUps(tenantId: string, canReadParties: boolean) {
    return this.prisma.$queryRaw<{ leadId: string; dueAt: Date | null }[]>`
      SELECT "leadId", min("dueAt") AS "dueAt"
      FROM crm."Activity"
      WHERE "tenantId" = ${tenantId} AND "leadId" IS NOT NULL AND "status" = 'OPEN'
        AND (${canReadParties} OR "partyId" IS NULL)
        AND "type" IN ('TASK', 'CALL', 'MEETING') AND "outreachWorkspaceId" IS NULL
      GROUP BY "leadId"
    `;
  }

  outreach(tenantId: string, workspaceId: string, canReadParties: boolean) {
    return this.prisma.$queryRaw<LeadBoardActivity[]>`
      SELECT DISTINCT ON (a."leadId", a.direction)
        a."leadId", a.direction, a.metadata->>'crmOutreachMailboxId' AS "mailboxId",
        a."activityDate" AS at, a."communicationStatus" AS status, a."partyId",
        CASE WHEN r.status = 'SENT' AND NOT EXISTS (
          SELECT 1 FROM crm."Activity" newer
          WHERE newer."tenantId" = a."tenantId" AND newer."leadId" = a."leadId"
            AND newer."outreachWorkspaceId" = a."outreachWorkspaceId"
            AND newer.direction = 'OUTBOUND' AND newer.metadata->>'crmOutreachMessageId' IS NOT NULL
            AND (newer."activityDate", newer.id) > (a."activityDate", a.id)
        ) THEN r.recipient END AS "confirmedNoReplyRecipient"
      FROM crm."Activity" a
      LEFT JOIN crm."CrmNoReplyReminder" r ON r."tenantId" = a."tenantId"
        AND r."workspaceId" = a."outreachWorkspaceId" AND r."leadId" = a."leadId"
        AND r."activityId" = a.id
      WHERE a."tenantId" = ${tenantId} AND a."outreachWorkspaceId" = ${workspaceId}
        AND a."leadId" IS NOT NULL AND a."activityDate" IS NOT NULL
        AND (${canReadParties} OR a."partyId" IS NULL)
        AND a."providerKey" IN ('crm-mail-outreach', 'crm-mail-resend')
        AND (a.direction = 'INBOUND'
          OR (a.direction = 'OUTBOUND' AND a."communicationStatus" IN ('SENT', 'DELIVERED')))
        AND a.metadata->>'crmOutreachMailboxId' IS NOT NULL
        AND a.metadata->>'crmOutreachMessageId' IS NOT NULL
      ORDER BY a."leadId", a.direction, a."activityDate" DESC, a.id DESC
    `;
  }
}

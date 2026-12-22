import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { Prisma } from "@prisma/client";
import type {
  LeadBoardActivity,
  LeadBoardSignalsPort,
  LeadReplySource,
} from "../../application/ports/lead-board-signals.port";

import {
  CRM_NO_REPLY_REMINDER_PORT,
  type CrmNoReplyReminderPort,
} from "../../application/ports/crm-no-reply-reminder.port";

type OutreachRow = LeadBoardActivity & { activityId: string; latestAttempt: boolean };

@Injectable()
export class PrismaLeadBoardSignalsAdapter implements LeadBoardSignalsPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CRM_NO_REPLY_REMINDER_PORT) private readonly reminders: CrmNoReplyReminderPort
  ) {}

  async latestReply(tenantId: string, workspaceId: string, leadId: string, mailboxIds: string[]) {
    if (!mailboxIds.length) {
      return null;
    }
    const [row] = await this.prisma.$queryRaw<LeadReplySource[]>`
      SELECT a.id AS "activityId", a.metadata->>'crmOutreachMailboxId' AS "mailboxId",
        a.metadata->>'crmOutreachMessageId' AS "messageId", a."activityDate" AS "activityAt",
        l.status, l."linkVersion", l."updatedAt" AS "leadUpdatedAt"
      FROM crm."Activity" a
      INNER JOIN crm."Lead" l ON l.id = a."leadId" AND l."tenantId" = a."tenantId"
      WHERE ${this.outreachScope(tenantId, workspaceId, true)}
        AND a."leadId" = ${leadId}
        AND a.metadata->>'crmOutreachMailboxId' IN (${Prisma.join(mailboxIds)})
        AND a.direction = 'INBOUND'
        AND a."providerKey" = 'crm-mail-outreach'
        AND a."recordSource" = 'INTEGRATION'
      ORDER BY a."activityDate" DESC, a.id DESC
      LIMIT 1
    `;
    return row ?? null;
  }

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

  async outreachMailboxIds(
    tenantId: string,
    workspaceId: string,
    canReadParties: boolean,
    leadId?: string
  ) {
    const rows = await this.prisma.$queryRaw<{ mailboxId: string }[]>`
      SELECT DISTINCT a.metadata->>'crmOutreachMailboxId' AS "mailboxId"
      FROM crm."Activity" a
      WHERE ${this.outreachScope(tenantId, workspaceId, canReadParties)}
        ${leadId ? Prisma.sql`AND a."leadId" = ${leadId} AND a.direction = 'INBOUND'` : Prisma.empty}
    `;
    return rows.map(({ mailboxId }) => mailboxId);
  }

  async outreach(
    tenantId: string,
    workspaceId: string,
    canReadParties: boolean,
    mailboxIds: string[]
  ) {
    if (!mailboxIds.length) {
      return [];
    }
    const readableMailboxes = Prisma.join(mailboxIds);
    const rows = await this.prisma.$queryRaw<OutreachRow[]>`
      SELECT DISTINCT ON (a."leadId", a.direction)
        a."leadId", a.direction, a.metadata->>'crmOutreachMailboxId' AS "mailboxId",
        a."activityDate" AS at, a."communicationStatus" AS status, a."partyId",
        a.id AS "activityId",
        CASE WHEN r.status = 'SENT' THEN r.recipient END AS "confirmedNoReplyRecipient",
        a.direction = 'OUTBOUND' AND NOT EXISTS (
          SELECT 1 FROM crm."Activity" newer
          WHERE newer."tenantId" = a."tenantId" AND newer."leadId" = a."leadId"
            AND newer."outreachWorkspaceId" = a."outreachWorkspaceId"
            AND (${canReadParties} OR newer."partyId" IS NULL)
            AND newer.direction = 'OUTBOUND' AND newer.metadata->>'crmOutreachMessageId' IS NOT NULL
            AND newer.metadata->>'crmOutreachMailboxId' IN (${readableMailboxes})
            AND (newer."activityDate", newer.id) > (a."activityDate", a.id)
        ) AS "latestAttempt"
      FROM crm."Activity" a
      LEFT JOIN crm."CrmNoReplyReminder" r ON r."tenantId" = a."tenantId"
        AND r."workspaceId" = a."outreachWorkspaceId" AND r."leadId" = a."leadId"
        AND r."activityId" = a.id
      WHERE ${this.outreachScope(tenantId, workspaceId, canReadParties)}
        AND a.metadata->>'crmOutreachMailboxId' IN (${readableMailboxes})
        AND (a.direction = 'INBOUND'
          OR (a.direction = 'OUTBOUND' AND a."communicationStatus" IN ('SENT', 'DELIVERED')))
      ORDER BY a."leadId", a.direction, a."activityDate" DESC, a.id DESC
    `;
    const retained = await this.reminders.completedScanRecipients(
      { tenantId, workspaceId },
      rows.flatMap(({ latestAttempt, activityId, confirmedNoReplyRecipient }) =>
        latestAttempt && !confirmedNoReplyRecipient ? [activityId] : []
      )
    );
    return rows.map(({ activityId, latestAttempt, ...row }) => ({
      ...row,
      confirmedNoReplyRecipient: latestAttempt
        ? (row.confirmedNoReplyRecipient ?? retained.get(activityId) ?? null)
        : null,
    }));
  }

  private outreachScope(tenantId: string, workspaceId: string, canReadParties: boolean) {
    return Prisma.sql`
      a."tenantId" = ${tenantId} AND a."outreachWorkspaceId" = ${workspaceId}
        AND a."leadId" IS NOT NULL AND a."activityDate" IS NOT NULL
        AND (${canReadParties} OR a."partyId" IS NULL)
        AND a."providerKey" IN ('crm-mail-outreach', 'crm-mail-resend')
        AND a.metadata->>'crmOutreachMailboxId' IS NOT NULL
        AND a.metadata->>'crmOutreachMessageId' IS NOT NULL
    `;
  }
}

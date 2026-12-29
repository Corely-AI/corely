import { toEntity, toJsonInput, type ActivityRow } from "./prisma-activity-mapping";
import { readCrmTimeline } from "./prisma-crm-timeline";
import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import { ConflictError, ValidationError, type TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import type { CrmTimelineFilter } from "@corely/contracts";
import { ActivityEntity } from "../../domain/activity.entity";
import type {
  ActivityRepoPort,
  ListActivitiesFilters,
  ListActivitiesResult,
  TimelineResult,
  UpsertWebhookEventInput,
} from "../../application/ports/activity-repository.port";

@Injectable()
export class PrismaActivityRepoAdapter implements ActivityRepoPort {
  constructor(private readonly prisma: PrismaService) {}

  dealBoardActivity(tenantId: string, dealIds: string[], canReadParties: boolean) {
    const now = new Date();
    return this.prisma.$queryRaw<Awaited<ReturnType<ActivityRepoPort["dealBoardActivity"]>>>`
      WITH visible AS (
        SELECT id, "dealId", subject,
          CASE WHEN "activityDate" <= ${now} THEN "activityDate" ELSE "updatedAt" END AS occurred,
          CASE WHEN status = 'OPEN' AND type IN ('TASK', 'CALL', 'MEETING')
            THEN "dueAt" END AS due
        FROM crm."Activity"
        WHERE "tenantId" = ${tenantId}
          AND "dealId" IN (${Prisma.join(dealIds)})
          AND (${canReadParties} OR "partyId" IS NULL)
          AND "outreachWorkspaceId" IS NULL
          AND type <> 'COMMUNICATION'
      )
      SELECT DISTINCT ON ("dealId") "dealId", subject, due AS "dueAt",
        max(occurred) OVER (PARTITION BY "dealId") AS "lastAt"
      FROM visible
      ORDER BY "dealId", due ASC NULLS LAST, id
    `;
  }

  async lock(tenantId: string, activityId: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT id FROM crm."Activity" WHERE id = ${activityId} AND "tenantId" = ${tenantId} FOR UPDATE`;
  }

  async findById(
    tenantId: string,
    activityId: string,
    tx?: TransactionContext
  ): Promise<ActivityEntity | null> {
    const row = await getPrismaClient(this.prisma, tx).activity.findFirst({
      where: { id: activityId, tenantId },
    });

    if (!row) {
      return null;
    }

    return toEntity(row as ActivityRow);
  }

  async findCommunicationByExternalMessageId(
    tenantId: string,
    providerKey: string,
    externalMessageId: string,
    tx?: TransactionContext
  ): Promise<ActivityEntity | null> {
    const row = await getPrismaClient(this.prisma, tx).activity.findFirst({
      where: {
        tenantId,
        type: "COMMUNICATION",
        providerKey,
        externalMessageId,
      },
      orderBy: { createdAt: "desc" },
    });
    return row ? toEntity(row as ActivityRow) : null;
  }

  async findCommunicationByExternalThreadId(
    tenantId: string,
    providerKey: string,
    externalThreadId: string
  ): Promise<ActivityEntity | null> {
    const row = await this.prisma.activity.findFirst({
      where: {
        tenantId,
        type: "COMMUNICATION",
        providerKey,
        externalThreadId,
      },
      orderBy: { createdAt: "desc" },
    });
    return row ? toEntity(row as ActivityRow) : null;
  }

  async findLatestOutboundCommunicationByRecipient(
    tenantId: string,
    providerKey: string,
    recipientEmail: string
  ): Promise<ActivityEntity | null> {
    const normalizedRecipient = recipientEmail.trim().toLowerCase();
    const rows = await this.prisma.activity.findMany({
      where: {
        tenantId,
        type: "COMMUNICATION",
        providerKey,
        direction: "OUTBOUND",
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    for (const raw of rows) {
      const activity = toEntity(raw as ActivityRow);
      const recipients = [
        ...(activity.toRecipients ?? []),
        ...(activity.ccRecipients ?? []),
        ...(activity.participants ?? []),
        ...(activity.messageTo ? [activity.messageTo] : []),
      ].map((email) => email.trim().toLowerCase());

      if (recipients.includes(normalizedRecipient)) {
        return activity;
      }
    }

    return null;
  }

  async list(
    tenantId: string,
    filters: ListActivitiesFilters,
    pageSize = 20,
    cursor?: string
  ): Promise<ListActivitiesResult> {
    const where: Prisma.ActivityWhereInput = {
      tenantId,
      OR: [{ outreachWorkspaceId: filters.workspaceId ?? "" }, { outreachWorkspaceId: null }],
      ...(filters.pinned ? { metadata: { path: ["crmPinned"], equals: true } } : {}),
      ...(filters.partyIds
        ? { partyId: { in: filters.partyIds } }
        : filters.partyId
          ? { partyId: filters.partyId }
          : {}),
      ...(filters.dealId ? { dealId: filters.dealId } : {}),
      ...(filters.leadId ? { leadId: filters.leadId } : {}),
      ...(filters.recordAccess?.deals === false ? { dealId: null, leadId: null } : {}),
      ...(filters.recordAccess?.parties === false ? { partyId: null } : {}),
      ...(filters.type ? { type: filters.type } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.channelKey ? { channelKey: filters.channelKey } : {}),
      ...(filters.direction ? { direction: filters.direction } : {}),
      ...(filters.communicationStatus ? { communicationStatus: filters.communicationStatus } : {}),
      ...(filters.assignedToUserId ? { assignedToUserId: filters.assignedToUserId } : {}),
      ...(filters.activityDateFrom || filters.activityDateTo
        ? {
            activityDate: {
              ...(filters.activityDateFrom ? { gte: filters.activityDateFrom } : {}),
              ...(filters.activityDateTo ? { lte: filters.activityDateTo } : {}),
            },
          }
        : {}),
    };

    if (
      cursor &&
      !(await this.prisma.activity.findFirst({
        where: { ...where, id: cursor },
        select: { id: true },
      }))
    ) {
      throw new ValidationError("Invalid activity cursor");
    }
    const results = await this.prisma.activity.findMany({
      where,
      take: pageSize,
      skip: cursor ? 1 : 0,
      ...(cursor ? { cursor: { id: cursor } } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    });

    const items = results.map((row) => toEntity(row as ActivityRow));
    const nextCursor = items.length === pageSize ? (items.at(-1)?.id ?? null) : null;

    return { items, nextCursor };
  }

  async create(tenantId: string, activity: ActivityEntity, tx?: TransactionContext): Promise<void> {
    if (tenantId !== activity.tenantId) {
      throw new Error("Tenant mismatch when creating activity");
    }

    await getPrismaClient(this.prisma, tx).activity.create({
      data: {
        id: activity.id,
        tenantId: activity.tenantId,
        type: activity.type,
        subject: activity.subject,
        body: activity.body,
        channelKey: activity.channelKey,
        direction: activity.direction,
        outreachWorkspaceId:
          typeof activity.metadata?.crmOutreachWorkspaceId === "string"
            ? activity.metadata.crmOutreachWorkspaceId
            : null,
        communicationStatus: activity.communicationStatus,
        activityDate: activity.activityDate,
        ownerId: activity.ownerId,
        recordSource: activity.recordSource,
        recordSourceDetails: toJsonInput(activity.recordSourceDetails),
        toRecipients: toJsonInput(activity.toRecipients),
        ccRecipients: toJsonInput(activity.ccRecipients),
        participants: toJsonInput(activity.participants),
        threadKey: activity.threadKey,
        externalThreadId: activity.externalThreadId,
        externalMessageId: activity.externalMessageId,
        providerKey: activity.providerKey,
        errorCode: activity.errorCode,
        errorMessage: activity.errorMessage,
        rawProviderPayload: toJsonInput(activity.rawProviderPayload),
        attachments: toJsonInput(activity.attachments),
        messageDirection: activity.messageDirection,
        messageTo: activity.messageTo,
        openUrl: activity.openUrl,
        leadId: activity.leadId,
        partyId: activity.partyId,
        dealId: activity.dealId,
        dueAt: activity.dueAt,
        completedAt: activity.completedAt,
        status: activity.status,
        assignedToUserId: activity.assignedToUserId,
        createdByUserId: activity.createdByUserId,
        createdAt: activity.createdAt,
        updatedAt: activity.updatedAt,
        outcome: activity.outcome,
        durationSeconds: activity.durationSeconds,
        location: activity.location,
        attendees: toJsonInput(activity.attendees),
        metadata: toJsonInput(activity.metadata),
      },
    });
  }

  async update(tenantId: string, activity: ActivityEntity, tx?: TransactionContext): Promise<void> {
    if (tenantId !== activity.tenantId) {
      throw new Error("Tenant mismatch when updating activity");
    }

    activity.updatedAt = new Date(
      Math.max(activity.updatedAt.getTime(), activity.persistedUpdatedAt.getTime() + 1)
    );
    const result = await getPrismaClient(this.prisma, tx).activity.updateMany({
      where: { id: activity.id, tenantId, updatedAt: activity.persistedUpdatedAt },
      data: {
        type: activity.type,
        subject: activity.subject,
        body: activity.body,
        outreachWorkspaceId:
          typeof activity.metadata?.crmOutreachWorkspaceId === "string"
            ? activity.metadata.crmOutreachWorkspaceId
            : null,
        channelKey: activity.channelKey,
        direction: activity.direction,
        communicationStatus: activity.communicationStatus,
        activityDate: activity.activityDate,
        ownerId: activity.ownerId,
        recordSource: activity.recordSource,
        recordSourceDetails: toJsonInput(activity.recordSourceDetails),
        toRecipients: toJsonInput(activity.toRecipients),
        ccRecipients: toJsonInput(activity.ccRecipients),
        participants: toJsonInput(activity.participants),
        threadKey: activity.threadKey,
        externalThreadId: activity.externalThreadId,
        externalMessageId: activity.externalMessageId,
        providerKey: activity.providerKey,
        errorCode: activity.errorCode,
        errorMessage: activity.errorMessage,
        rawProviderPayload: toJsonInput(activity.rawProviderPayload),
        attachments: toJsonInput(activity.attachments),
        messageDirection: activity.messageDirection,
        messageTo: activity.messageTo,
        openUrl: activity.openUrl,
        leadId: activity.leadId,
        partyId: activity.partyId,
        dealId: activity.dealId,
        dueAt: activity.dueAt,
        completedAt: activity.completedAt,
        status: activity.status,
        assignedToUserId: activity.assignedToUserId,
        updatedAt: activity.updatedAt,
        outcome: activity.outcome,
        durationSeconds: activity.durationSeconds,
        location: activity.location,
        attendees: toJsonInput(activity.attendees),
        metadata: toJsonInput(activity.metadata),
      },
    });
    if (result.count !== 1) {
      throw new ConflictError("The activity changed. Reload and retry.");
    }
  }

  async getTimeline(
    tenantId: string,
    entityType: "lead" | "party" | "deal",
    entityId: string,
    pageSize = 100,
    cursor?: string,
    includeRelatedDeals = false,
    includePartyRecords = false,
    filter: CrmTimelineFilter = "ALL",
    partyIds: string[] = [entityId],
    workspaceId?: string
  ): Promise<TimelineResult> {
    return readCrmTimeline(
      this.prisma,
      tenantId,
      entityType,
      entityId,
      pageSize,
      cursor,
      includeRelatedDeals,
      includePartyRecords,
      filter,
      partyIds,
      workspaceId,
      (raw) => {
        const activity = toEntity(raw as ActivityRow);
        const isCommunication = activity.type === "COMMUNICATION";
        const mailboxOutreach = typeof activity.metadata?.crmOutreachMessageId === "string";
        const sentFromDraft = mailboxOutreach && !!activity.metadata?.crmOutreachDraftReceiptId;
        return {
          id: activity.id,
          type: isCommunication ? ("MESSAGE" as const) : ("ACTIVITY" as const),
          timestamp: activity.activityDate ?? activity.createdAt,
          subject: sentFromDraft ? "Outbound email" : activity.subject,
          body: sentFromDraft ? null : activity.body,
          actorUserId: activity.createdByUserId,
          channelKey: activity.channelKey ?? undefined,
          direction: activity.direction ?? activity.messageDirection ?? undefined,
          status: activity.communicationStatus ?? undefined,
          to: sentFromDraft
            ? undefined
            : (activity.toRecipients?.at(0) ?? activity.messageTo ?? undefined),
          threadKey: activity.threadKey ?? activity.externalThreadId ?? undefined,
          openUrl: activity.openUrl ?? undefined,
          metadata: {
            activityType: activity.type,
            mailboxOutreach,
            ...(sentFromDraft ? { sentFromDraft } : {}),
            mailboxOutreachSender: activity.metadata?.crmOutreachSender,
            pinned: activity.metadata?.crmPinned === true,
            attachments: activity.attachments ?? [],
            activityStatus: activity.status,
            communicationStatus: activity.communicationStatus,
            recordSource: activity.recordSource,
            assignedToUserId: activity.assignedToUserId,
            dueAt: activity.dueAt?.toISOString() ?? null,
            completedAt: activity.completedAt?.toISOString() ?? null,
            outcome: activity.outcome,
            durationSeconds: activity.durationSeconds,
            location: activity.location,
            attendees: activity.attendees,
            externalMessageId: activity.externalMessageId,
            externalThreadId: activity.externalThreadId,
            providerKey: activity.providerKey,
            errorCode: activity.errorCode,
            errorMessage: activity.errorMessage,
          },
        };
      }
    );
  }

  async lastCommunicationWebhookAt(
    tenantId: string,
    providerKey: string,
    externalMessageId: string,
    tx: TransactionContext
  ) {
    const row = await getPrismaClient(this.prisma, tx).communicationWebhookEvent.findFirst({
      where: { tenantId, providerKey, externalMessageId },
      select: { eventTimestamp: true },
      orderBy: { eventTimestamp: "desc" },
    });
    return row?.eventTimestamp ?? null;
  }
  async upsertWebhookEvent(
    input: UpsertWebhookEventInput,
    tx?: TransactionContext
  ): Promise<boolean> {
    const { count } = await getPrismaClient(this.prisma, tx).communicationWebhookEvent.createMany({
      data: {
        tenantId: input.tenantId,
        providerKey: input.providerKey,
        channelKey: input.channelKey,
        externalMessageId: input.externalMessageId,
        eventType: input.eventType,
        eventTimestamp: input.eventTimestamp,
        payload: (toJsonInput(input.payload) ?? {}) as Prisma.InputJsonValue,
        activityId: input.activityId ?? null,
      },
      skipDuplicates: true,
    });
    return count > 0;
  }
}

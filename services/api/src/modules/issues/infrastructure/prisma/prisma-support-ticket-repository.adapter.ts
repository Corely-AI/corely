import { Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { Prisma } from "@prisma/client";
import { CustomerSupportChannelSchema, SUPPORT_REPORT_MAX_TICKETS } from "@corely/contracts";
import type {
  SupportMessageVisibility,
  SupportTicketCategory,
  SupportTicketStatus,
} from "@corely/contracts";
import type { SupportMessage, SupportTicket } from "../../domain/support-ticket.rules";
import type {
  SupportActivity,
  SupportReportRow,
  SupportQueueScope,
  SupportScope,
  SupportTicketFilters,
  SupportTicketPatch,
  SupportTicketRepositoryPort,
} from "../../application/ports/support-ticket-repository.port";

type IssueRow = Prisma.IssueGetPayload<object>;

const OPEN_STATUSES = ["NEW", "IN_PROGRESS", "WAITING", "REOPENED"] as const;

const toTicket = (row: IssueRow): SupportTicket => ({
  id: row.id,
  tenantId: row.tenantId,
  workspaceId: row.workspaceId ?? "",
  category: row.supportCategory as SupportTicketCategory,
  ...(row.supportKind === "CUSTOMER" && row.supportChannel
    ? {
        customer: {
          channel: CustomerSupportChannelSchema.parse(row.supportChannel),
          contact: {
            email: row.supportContactEmail,
            ...(row.supportContactName ? { name: row.supportContactName } : {}),
          },
        },
      }
    : {}),
  title: row.title,
  description: row.description ?? "",
  status: row.status as SupportTicketStatus,
  priority: row.priority,
  version: row.version,
  requesterUserId: row.reporterUserId,
  assigneeUserId: row.assigneeUserId,
  clockStartedAt: row.supportClockStartedAt,
  responseDueAt: row.supportResponseDueAt,
  respondedAt: row.supportRespondedAt,
  resolvedAt: row.resolvedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Every query is pinned to one tenant and workspace and to rows that are support tickets. */
const scoped = (scope: SupportQueueScope): Prisma.IssueWhereInput => ({
  tenantId: scope.tenantId,
  workspaceId: scope.workspaceId,
  supportCategory: { not: null },
  supportKind: scope.kind ?? null,
});

const parseDetail = (value: string | null): Record<string, string> => {
  if (!value) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => {
        return typeof entry[1] === "string";
      })
    );
  } catch {
    return {};
  }
};

const toActivityRow = (scope: SupportQueueScope, ticketId: string, activity: SupportActivity) => ({
  id: activity.id,
  tenantId: scope.tenantId,
  issueId: ticketId,
  // The Issues activity enum is reused; the helpdesk event name lives in the metadata.
  type:
    activity.event === "CREATED"
      ? ("CREATED" as const)
      : activity.event === "ASSIGNED"
        ? ("ASSIGNED" as const)
        : activity.event === "REPLIED" || activity.event === "NOTE_ADDED"
          ? ("COMMENT_ADDED" as const)
          : ("STATUS_CHANGED" as const),
  metadataJson: JSON.stringify({ ...activity.detail, event: activity.event }),
  createdAt: activity.createdAt,
  createdByUserId: activity.actorUserId,
});

@Injectable()
export class PrismaSupportTicketRepositoryAdapter implements SupportTicketRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async insert(ticket: SupportTicket, tx: TransactionContext): Promise<boolean> {
    const client = getPrismaClient(this.prisma, tx);
    const { count } = await client.issue.createMany({
      data: {
        id: ticket.id,
        tenantId: ticket.tenantId,
        workspaceId: ticket.workspaceId,
        supportCategory: ticket.category,
        supportKind: ticket.customer ? "CUSTOMER" : null,
        supportChannel: ticket.customer?.channel,
        supportContactEmail: ticket.customer?.contact.email,
        supportContactName: ticket.customer?.contact.name,
        title: ticket.title,
        description: ticket.description,
        status: ticket.status,
        priority: ticket.priority,
        // Internal tickets have no field, customer or manufacturer site.
        siteType: "FIELD",
        reporterUserId: ticket.requesterUserId,
        supportClockStartedAt: ticket.clockStartedAt,
        supportResponseDueAt: ticket.responseDueAt,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
      },
      skipDuplicates: true,
    });
    return count === 1;
  }

  async find(scope: SupportQueueScope, id: string, tx?: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    const row = await client.issue.findFirst({ where: { ...scoped(scope), id } });
    return row ? toTicket(row) : null;
  }

  async findForUpdate(scope: SupportQueueScope, id: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT "id" FROM "crm"."Issue" WHERE "id" = ${id} AND "tenantId" = ${scope.tenantId}
        AND "workspaceId" = ${scope.workspaceId} AND "supportCategory" IS NOT NULL
        AND "supportKind" IS NOT DISTINCT FROM ${scope.kind ?? null}::text FOR UPDATE`;
    return this.find(scope, id, tx);
  }

  async list(
    scope: SupportQueueScope,
    filters: SupportTicketFilters,
    page: { page: number; pageSize: number }
  ) {
    const where: Prisma.IssueWhereInput = { ...scoped(scope) };
    if (filters.requesterUserId) {
      where.reporterUserId = filters.requesterUserId;
    }
    if (filters.status) {
      where.status = filters.status;
    }
    const statusFilters: Prisma.IssueWhereInput[] = [];
    if (filters.open !== undefined) {
      statusFilters.push({
        status: { in: filters.open ? [...OPEN_STATUSES] : ["RESOLVED", "CLOSED"] },
      });
    }
    if (filters.category) {
      where.supportCategory = filters.category;
    }
    if (filters.priority) {
      where.priority = filters.priority;
    }
    if (filters.assigneeUserId !== undefined) {
      where.assigneeUserId = filters.assigneeUserId;
    }
    if (filters.overdueAt) {
      where.supportRespondedAt = null;
      where.supportResponseDueAt = { lt: filters.overdueAt };
      statusFilters.push({ status: { in: [...OPEN_STATUSES] } });
    }
    where.AND = statusFilters;
    if (filters.q) {
      // Search covers the ticket's own title and description only. Messages and internal
      // notes are never matched, so a note cannot surface through a search result.
      where.OR = [
        { title: { contains: filters.q, mode: "insensitive" } },
        { description: { contains: filters.q, mode: "insensitive" } },
      ];
    }
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.issue.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
      this.prisma.issue.count({ where }),
    ]);
    return { items: rows.map(toTicket), total };
  }

  async scanOpenCustomerEmailIds(
    scope: SupportScope,
    cursor: string | undefined,
    take: number,
    tx: TransactionContext,
    includeDigitalChannels = false
  ) {
    const rows = await getPrismaClient(this.prisma, tx).issue.findMany({
      where: {
        ...scoped({ ...scope, kind: "CUSTOMER" }),
        supportChannel: includeDigitalChannels ? { in: ["EMAIL", "WEB_CHAT", "MOBILE"] } : "EMAIL",
        status: { in: [...OPEN_STATUSES] },
        ...(cursor && { id: { gt: cursor } }),
      },
      select: { id: true },
      orderBy: { id: "asc" },
      take,
    });
    return rows.map(({ id }) => id);
  }

  async update(
    scope: SupportQueueScope,
    id: string,
    expectedVersion: number | null,
    patch: SupportTicketPatch,
    tx: TransactionContext
  ): Promise<boolean> {
    const client = getPrismaClient(this.prisma, tx);
    const { count } = await client.issue.updateMany({
      where: {
        ...scoped(scope),
        id,
        ...(expectedVersion === null ? {} : { version: expectedVersion }),
      },
      data: {
        status: patch.status,
        priority: patch.priority,
        assigneeUserId: patch.assigneeUserId,
        supportClockStartedAt: patch.clockStartedAt,
        supportResponseDueAt: patch.responseDueAt,
        supportRespondedAt: patch.respondedAt,
        resolvedAt: patch.resolvedAt,
        resolvedByUserId: patch.resolvedByUserId,
        closedAt: patch.closedAt,
        updatedAt: patch.updatedAt,
        version: { increment: 1 },
      },
    });
    return count === 1;
  }

  async insertMessage(scope: SupportQueueScope, message: SupportMessage, tx: TransactionContext) {
    const client = getPrismaClient(this.prisma, tx);
    const { count } = await client.issueComment.createMany({
      data: {
        id: message.id,
        tenantId: scope.tenantId,
        issueId: message.ticketId,
        body: message.body,
        visibility: message.visibility,
        createdByUserId: message.authorUserId,
        createdAt: message.createdAt,
      },
      skipDuplicates: true,
    });
    return count === 1;
  }

  async listMessages(
    scope: SupportQueueScope,
    ticketId: string,
    visibility?: SupportMessageVisibility
  ): Promise<SupportMessage[]> {
    const rows = await this.prisma.issueComment.findMany({
      where: {
        tenantId: scope.tenantId,
        issueId: ticketId,
        issue: scoped(scope),
        ...(visibility ? { visibility } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      ticketId: row.issueId,
      visibility: row.visibility === "REPLY" ? "REPLY" : "INTERNAL",
      body: row.body,
      authorUserId: row.createdByUserId,
      createdAt: row.createdAt,
    }));
  }

  async addActivity(
    scope: SupportQueueScope,
    ticketId: string,
    activity: SupportActivity,
    tx: TransactionContext
  ): Promise<void> {
    const client = getPrismaClient(this.prisma, tx);
    await client.issueActivity.create({ data: toActivityRow(scope, ticketId, activity) });
  }

  async claimActivity(
    scope: SupportQueueScope,
    ticketId: string,
    activity: SupportActivity,
    tx: TransactionContext
  ): Promise<boolean> {
    const { count } = await getPrismaClient(this.prisma, tx).issueActivity.createMany({
      data: [toActivityRow(scope, ticketId, activity)],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async listActivity(scope: SupportQueueScope, ticketId: string): Promise<SupportActivity[]> {
    const rows = await this.prisma.issueActivity.findMany({
      where: { tenantId: scope.tenantId, issueId: ticketId, issue: scoped(scope) },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map((row) => {
      const { event, ...detail } = parseDetail(row.metadataJson);
      return {
        id: row.id,
        event: event ?? row.type,
        actorUserId: row.createdByUserId,
        createdAt: row.createdAt,
        detail,
      };
    });
  }

  async createdBetween(
    scope: SupportQueueScope,
    from: Date,
    to: Date
  ): Promise<SupportReportRow[]> {
    const rows = await this.prisma.issue.findMany({
      where: { ...scoped(scope), createdAt: { gte: from, lt: to } },
      select: {
        supportCategory: true,
        supportClockStartedAt: true,
        supportResponseDueAt: true,
        supportRespondedAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: SUPPORT_REPORT_MAX_TICKETS + 1,
    });
    return rows.map((row) => ({
      category: row.supportCategory as SupportTicketCategory,
      clockStartedAt: row.supportClockStartedAt,
      responseDueAt: row.supportResponseDueAt,
      respondedAt: row.supportRespondedAt,
    }));
  }

  countResolvedBetween(scope: SupportQueueScope, from: Date, to: Date): Promise<number> {
    return this.prisma.issue.count({
      where: {
        ...scoped(scope),
        activity: {
          some: {
            tenantId: scope.tenantId,
            type: "STATUS_CHANGED",
            createdAt: { gte: from, lt: to },
            AND: [
              { metadataJson: { contains: '"to":"RESOLVED"' } },
              { metadataJson: { contains: '"event":"STATUS_CHANGED"' } },
            ],
          },
        },
      },
    });
  }

  countOpen(scope: SupportQueueScope, filter: { unassigned?: boolean; overdueAt?: Date } = {}) {
    return this.prisma.issue.count({
      where: {
        ...scoped(scope),
        status: { in: [...OPEN_STATUSES] },
        ...(filter.unassigned ? { assigneeUserId: null } : {}),
        ...(filter.overdueAt
          ? { supportRespondedAt: null, supportResponseDueAt: { lt: filter.overdueAt } }
          : {}),
      },
    });
  }
}

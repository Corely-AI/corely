import { vi } from "vitest";
import type { SupportFilesPort } from "../application/ports/support-files.port";
import { SupportAttachmentsUseCase } from "../application/support/support-attachments.usecase";
import type {
  AuditPort,
  OutboxEventEnvelope,
  TransactionContext,
  UnitOfWorkPort,
} from "@corely/kernel";
import type { EntityLink, ExtEntityLinkPort, ExtKvPort, KvEntry } from "@corely/data";
import type { NotificationIntentPayload } from "@corely/contracts";
import type { IssueAttachment } from "../domain/issue.types";
import type { SupportMessage, SupportTicket } from "../domain/support-ticket.rules";
import type { IssueAttachmentRepositoryPort } from "../application/ports/issue-attachment-repository.port";
import type {
  SupportActivity,
  SupportLinkReaders,
  SupportScope,
  SupportTicketRepositoryPort,
} from "../application/ports/support-ticket-repository.port";
import { SupportAccessService } from "../application/support/support-access.service";
import { SupportDeskUseCase } from "../application/support/support-desk.usecase";
import { SupportLinksService } from "../application/support/support-links.service";
import { SupportMessagesUseCase } from "../application/support/support-messages.usecase";
import { SupportSettingsStore } from "../application/support/support-settings.store";
import { SupportTicketsUseCase } from "../application/support/support-tickets.usecase";

export const OWN = ["helpdesk.own.read", "helpdesk.own.submit"];
export const AGENT = [...OWN, "helpdesk.queue.manage"];
export const scope = { tenantId: "tenant-a", workspaceId: "workspace-a" };
export const as = (userId: string, workspaceId = scope.workspaceId) => ({
  tenantId: scope.tenantId,
  workspaceId,
  userId,
});
export const key = (n: number) => `key-${String(n).padStart(8, "0")}`;

const OPEN = new Set(["NEW", "IN_PROGRESS", "WAITING", "REOPENED"]);
const inScope = (ticket: SupportTicket, s: SupportScope) =>
  ticket.tenantId === s.tenantId && ticket.workspaceId === s.workspaceId;

/** In-memory stand-in for the Prisma adapter with the same scoping and version semantics. */
export class MemorySupportRepository implements SupportTicketRepositoryPort {
  tickets = new Map<string, SupportTicket>();
  messages: SupportMessage[] = [];
  activity: Array<SupportActivity & { ticketId: string }> = [];

  async insert(ticket: SupportTicket) {
    if (this.tickets.has(ticket.id)) {
      return false;
    }
    this.tickets.set(ticket.id, { ...ticket });
    return true;
  }
  findForUpdate(scope: SupportScope, id: string) {
    return this.find(scope, id);
  }

  async find(s: SupportScope, id: string) {
    const ticket = this.tickets.get(id);
    return ticket && inScope(ticket, s) ? { ...ticket } : null;
  }
  async list(
    s: SupportScope,
    filters: Parameters<SupportTicketRepositoryPort["list"]>[1],
    page: { page: number; pageSize: number }
  ) {
    const items = [...this.tickets.values()].filter(
      (ticket) =>
        inScope(ticket, s) &&
        (!filters.requesterUserId || ticket.requesterUserId === filters.requesterUserId) &&
        (!filters.status || ticket.status === filters.status) &&
        (filters.open === undefined || OPEN.has(ticket.status) === filters.open) &&
        (!filters.category || ticket.category === filters.category) &&
        (!filters.priority || ticket.priority === filters.priority) &&
        (filters.assigneeUserId === undefined ||
          ticket.assigneeUserId === filters.assigneeUserId) &&
        (!filters.overdueAt ||
          (!ticket.respondedAt &&
            OPEN.has(ticket.status) &&
            ticket.responseDueAt !== null &&
            ticket.responseDueAt < filters.overdueAt)) &&
        (!filters.q ||
          `${ticket.title}\n${ticket.description}`.toLowerCase().includes(filters.q.toLowerCase()))
    );
    const start = (page.page - 1) * page.pageSize;
    return { items: items.slice(start, start + page.pageSize), total: items.length };
  }
  async scanOpenCustomerEmailIds(scope: SupportScope, cursor: string | undefined, take: number) {
    return [...this.tickets.values()]
      .filter(
        (ticket) =>
          inScope(ticket, scope) &&
          ticket.customer?.channel === "EMAIL" &&
          OPEN.has(ticket.status) &&
          (!cursor || ticket.id > cursor)
      )
      .map(({ id }) => id)
      .sort()
      .slice(0, take);
  }

  async update(
    s: SupportScope,
    id: string,
    expectedVersion: number | null,
    patch: Parameters<SupportTicketRepositoryPort["update"]>[3]
  ) {
    const ticket = this.tickets.get(id);
    if (
      !ticket ||
      !inScope(ticket, s) ||
      (expectedVersion !== null && ticket.version !== expectedVersion)
    ) {
      return false;
    }
    const defined = Object.fromEntries(
      Object.entries(patch).filter(
        ([field, value]) =>
          value !== undefined && field !== "resolvedByUserId" && field !== "closedAt"
      )
    );
    this.tickets.set(id, { ...ticket, ...defined, version: ticket.version + 1 });
    return true;
  }
  async insertMessage(_s: SupportScope, message: SupportMessage) {
    if (this.messages.some((item) => item.id === message.id)) {
      return false;
    }
    this.messages.push(message);
    return true;
  }
  async listMessages(s: SupportScope, ticketId: string, visibility?: "REPLY" | "INTERNAL") {
    if (!(await this.find(s, ticketId))) {
      return [];
    }
    return this.messages.filter(
      (message) =>
        message.ticketId === ticketId && (!visibility || message.visibility === visibility)
    );
  }
  async addActivity(_s: SupportScope, ticketId: string, activity: SupportActivity) {
    this.activity.push({ ...activity, ticketId });
  }
  async claimActivity(_s: SupportScope, ticketId: string, activity: SupportActivity) {
    if (this.activity.some((entry) => entry.id === activity.id)) {
      return false;
    }
    this.activity.push({ ...activity, ticketId });
    return true;
  }
  async listActivity(s: SupportScope, ticketId: string) {
    return (await this.find(s, ticketId))
      ? this.activity.filter((entry) => entry.ticketId === ticketId)
      : [];
  }
  async createdBetween(s: SupportScope, from: Date, to: Date) {
    return [...this.tickets.values()].filter(
      (ticket) => inScope(ticket, s) && ticket.createdAt >= from && ticket.createdAt < to
    );
  }
  async countResolvedBetween(s: SupportScope, from: Date, to: Date) {
    return new Set(
      this.activity
        .filter((entry) => {
          const ticket = this.tickets.get(entry.ticketId);
          return (
            ticket &&
            inScope(ticket, s) &&
            entry.event === "STATUS_CHANGED" &&
            entry.detail?.to === "RESOLVED" &&
            entry.createdAt >= from &&
            entry.createdAt < to
          );
        })
        .map((entry) => entry.ticketId)
    ).size;
  }
  async countOpen(s: SupportScope, filter: { unassigned?: boolean; overdueAt?: Date } = {}) {
    return (
      await this.list(
        s,
        {
          open: true,
          ...(filter.unassigned ? { assigneeUserId: null } : {}),
          overdueAt: filter.overdueAt,
        },
        { page: 1, pageSize: 10_000 }
      )
    ).total;
  }
}

export function supportHarness() {
  const state = {
    now: new Date("2026-12-01T09:00:00.000Z"),
    enabled: true,
    /** Workspace permissions per user id; edit to simulate a grant change. */
    grants: new Map<string, string[]>([
      ["employee-a", OWN],
      ["employee-b", OWN],
      ["agent-a", AGENT],
      ["agent-b", AGENT],
    ]),
    readableTargets: new Set<string>(["task:task-1", "request:request-1"]),
  };
  const repo = new MemorySupportRepository();
  const audits: Array<Parameters<AuditPort["log"]>[0]> = [];
  const events: OutboxEventEnvelope[] = [];
  const notifications: NotificationIntentPayload[] = [];
  const attachments: IssueAttachment[] = [];
  const kv = new Map<string, unknown>();
  const links: EntityLink[] = [];

  const tx = {} as TransactionContext;
  const uow: UnitOfWorkPort = { withinTransaction: (run) => run(tx) };
  const audit: AuditPort = { log: async (entry) => void audits.push(entry) };
  const outbox = { enqueue: async (event: OutboxEventEnvelope) => void events.push(event) };
  const clock = { now: () => new Date(state.now) };
  const access = new SupportAccessService(
    {
      execute: async (ctx: { userId?: string }) => ({
        permissions: {
          allowAll: false,
          allowed: state.grants.get(ctx.userId ?? "") ?? [],
          denied: [],
        },
      }),
    } as never,
    {
      getTenantEntitlement: async () => ({ isAppEnabled: () => state.enabled }),
    } as never
  );
  const attachmentRepo = {
    createMany: async (items: IssueAttachment[]) => void attachments.push(...items),
    listByIssue: async (_tenantId: string, issueId: string) =>
      attachments.filter((item) => item.issueId === issueId),
  } as unknown as IssueAttachmentRepositoryPort;
  const kvPort = {
    get: async (input: { scope: string; key: string }) =>
      kv.has(`${input.scope}/${input.key}`)
        ? ({ value: kv.get(`${input.scope}/${input.key}`) } as KvEntry)
        : null,
    set: async (input: { scope: string; key: string; value: unknown }) => {
      kv.set(`${input.scope}/${input.key}`, input.value);
      return { value: input.value } as KvEntry;
    },
  } as unknown as ExtKvPort;
  const same = (a: EntityLink, b: Partial<EntityLink>) =>
    a.fromEntityId === b.fromEntityId &&
    a.toEntityType === b.toEntityType &&
    a.toEntityId === b.toEntityId;
  let linkSequence = 0;
  const linkPort = {
    list: async (input: { fromEntityId?: string }) =>
      links.filter((link) => link.fromEntityId === input.fromEntityId),
    create: async (input: EntityLink) => {
      const record = { ...input, id: `link-${++linkSequence}` };
      links.push(record);
      return record;
    },
    delete: async (input: Partial<EntityLink>) => {
      const index = links.findIndex((link) => same(link, input));
      if (index >= 0) {
        links.splice(index, 1);
      }
    },
  } as unknown as ExtEntityLinkPort;
  const reader = (kind: string) => ({
    canRead: async (id: string) => state.readableTargets.has(`${kind}:${id}`),
  });
  const readers: SupportLinkReaders = { task: reader("task"), request: reader("request") };

  const settings = new SupportSettingsStore(kvPort);
  const linkService = new SupportLinksService(linkPort, readers);
  const tickets = new SupportTicketsUseCase(
    access,
    repo,
    attachmentRepo,
    uow,
    audit,
    outbox,
    clock,
    settings,
    linkService,
    {
      publish: async (payload: unknown) => {
        const next = payload as NotificationIntentPayload;
        // Mirrors Notifications: one row per dedupe key, but a new recipient on a repeated key
        // still gets a recipient row. Only an exact (key, recipient) repeat is dropped.
        const recipient = next.recipientUserIds[0];
        if (
          !notifications.some(
            (item) => item.dedupeKey === next.dedupeKey && item.recipientUserIds[0] === recipient
          )
        ) {
          notifications.push(next);
        }
      },
    }
  );
  const detailPublished = vi.fn();
  const messages = new SupportMessagesUseCase(access, tickets, repo, uow, audit, clock, {
    detailPublished,
  });
  const desk = new SupportDeskUseCase(
    access,
    tickets,
    linkService,
    settings,
    repo,
    uow,
    audit,
    clock
  );

  const stored = new Map<string, Buffer>();
  const registered = new Map<string, string>();
  const files: SupportFilesPort = {
    stage: async (owner, { filename, contentType, bytes }, attemptId) => {
      const objectKey = `${owner.workspaceId}/${owner.id}/${attemptId}`;
      stored.set(objectKey, bytes);
      return { filename, contentType, sizeBytes: bytes.length, objectKey };
    },
    register: async (_owner, file, _tx, id) => void registered.set(id, file.objectKey),
    discardUnregisteredAttempt: async (owner, attemptId) => {
      const key = `${owner.workspaceId}/${owner.id}/${attemptId}`;
      if (![...registered.values()].includes(key)) {
        stored.delete(key);
      }
    },
    downloadUrl: async (_owner, id) =>
      registered.has(id) ? `https://files.invalid/${registered.get(id)}` : null,
  };
  const attachmentsUseCase = new SupportAttachmentsUseCase(
    access,
    tickets,
    repo,
    attachmentRepo,
    files,
    uow,
    audit,
    clock,
    outbox
  );

  const submit = (userId = "employee-a", n = 1, title = "Laptop will not start") =>
    tickets.submit(
      {
        category: "HARDWARE",
        title,
        description: "It shows a black screen after the update.",
        idempotencyKey: key(n),
      },
      as(userId)
    );
  const advance = (hours: number) => {
    state.now = new Date(state.now.getTime() + hours * 60 * 60 * 1000);
  };

  return {
    state,
    detailPublished,
    repo,
    audits,
    events,
    notifications,
    attachments,
    stored,
    attachmentsUseCase,
    links,
    tickets,
    messages,
    desk,
    submit,
    advance,
  };
}

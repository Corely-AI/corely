import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  SUPPORT_TICKET_MAX_LINKS,
  SUPPORT_REPORT_MAX_DAYS,
  SUPPORT_REPORT_MAX_TICKETS,
  supportReportDays,
  SupportReportQuerySchema,
  SupportSettingsSchema,
  SupportTicketCategorySchema,
  SupportTicketLinkInputSchema,
  type SupportReport,
  type SupportSettings,
  type SupportTicketDetail,
  type SupportTicketLinkInput,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import { medianResponseMinutes } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { SupportAccessService } from "./support-access.service";
import { SupportLinksService } from "./support-links.service";
import { supportId } from "./support-projection";
import { SupportSettingsStore } from "./support-settings.store";
import { SupportTicketsUseCase } from "./support-tickets.usecase";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Agent-only helpdesk follow-up: linked records, the response target and the queue report. */
@Injectable()
export class SupportDeskUseCase {
  constructor(
    private readonly access: SupportAccessService,
    private readonly tickets: SupportTicketsUseCase,
    private readonly links: SupportLinksService,
    private readonly settings: SupportSettingsStore,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly repo: SupportTicketRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  private parseLink(raw: unknown): SupportTicketLinkInput {
    const parsed = SupportTicketLinkInputSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Choose a task or request to link");
    }
    return parsed.data;
  }

  /**
   * Links an existing task or request the agent can read. The target stays with its owner:
   * linking never approves a request or completes a task.
   */
  async link(
    ticketId: string,
    raw: unknown,
    remove: boolean,
    ctx: UseCaseContext
  ): Promise<SupportTicketDetail> {
    const target = remove && typeof raw === "string" ? raw : this.parseLink(raw);
    await this.uow.withinTransaction(async (tx) => {
      const auth = await this.access.requireManage(ctx, tx);
      if (!(await this.repo.findForUpdate(auth.scope, ticketId, tx))) {
        throw new NotFoundException("Ticket not found");
      }
      const stored = await this.links.stored(auth, ticketId, tx);
      const existing = stored.find((item) =>
        typeof target === "string"
          ? item.linkId === target
          : item.kind === target.kind && item.id === target.id
      );
      const link = remove ? existing : typeof target === "string" ? undefined : target;
      if (!link || (!remove && existing)) {
        return;
      }
      let referenceId = existing?.linkId;
      if (!remove) {
        if (!(await this.links.canRead(auth, link))) {
          throw new NotFoundException("That record was not found or is not available to you");
        }
        if (stored.length >= SUPPORT_TICKET_MAX_LINKS) {
          throw new ConflictException(`A ticket can reference ${SUPPORT_TICKET_MAX_LINKS} records`);
        }
        referenceId = (await this.links.add(auth, ticketId, link, tx)).id;
      } else {
        await this.links.remove(auth, ticketId, link, tx);
      }
      const now = this.clock.now();
      const event = remove ? "LINK_REMOVED" : "LINK_ADDED";
      await this.repo.addActivity(
        auth.scope,
        ticketId,
        {
          id: supportId([ticketId, event, referenceId ?? ""]),
          event,
          actorUserId: auth.userId,
          createdAt: now,
          detail: { kind: link.kind },
        },
        tx
      );
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: remove ? "helpdesk.ticket.link-removed" : "helpdesk.ticket.link-added",
          entityType: "SupportTicket",
          entityId: ticketId,
          metadata: { workspaceId: auth.scope.workspaceId, kind: link.kind, targetId: link.id },
        },
        tx
      );
    });
    return this.tickets.detail(ticketId, ctx);
  }

  async getSettings(ctx: UseCaseContext): Promise<SupportSettings> {
    const auth = await this.access.requireManage(ctx);
    return this.settings.get(auth.scope);
  }

  /** Applies to clocks started afterwards; running clocks keep their due instant. */
  async updateSettings(raw: unknown, ctx: UseCaseContext): Promise<SupportSettings> {
    const parsed = SupportSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Enter a response target between 1 and 720 hours");
    }
    return this.uow.withinTransaction(async (tx) => {
      const auth = await this.access.requireManage(ctx, tx);
      await this.settings.set(auth.scope, parsed.data, tx);
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: "helpdesk.settings.updated",
          entityType: "SupportSettings",
          entityId: auth.scope.workspaceId,
          metadata: { ...parsed.data, workspaceId: auth.scope.workspaceId },
        },
        tx
      );
      return parsed.data;
    });
  }

  /**
   * Counts and timings read from ticket records for one workspace. There are no per-person
   * figures, and the response target is an internal aim, not a contractual guarantee.
   */
  async report(raw: unknown, ctx: UseCaseContext): Promise<SupportReport> {
    const auth = await this.access.requireManage(ctx);
    const parsed = SupportReportQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Choose a valid report period");
    }
    // Days are UTC calendar days; `to` is inclusive.
    const from = new Date(`${parsed.data.from}T00:00:00.000Z`);
    const to = new Date(new Date(`${parsed.data.to}T00:00:00.000Z`).getTime() + DAY_MS);
    const days = supportReportDays(parsed.data.from, parsed.data.to);
    if (days < 1 || days > SUPPORT_REPORT_MAX_DAYS) {
      throw new BadRequestException(`Choose a period of up to ${SUPPORT_REPORT_MAX_DAYS} days`);
    }
    const now = this.clock.now();
    const [rows, resolved, openNow, overdueNow, unassignedNow, settings] = await Promise.all([
      this.repo.createdBetween(auth.scope, from, to),
      this.repo.countResolvedBetween(auth.scope, from, to),
      this.repo.countOpen(auth.scope),
      this.repo.countOpen(auth.scope, { overdueAt: now }),
      this.repo.countOpen(auth.scope, { unassigned: true }),
      this.settings.get(auth.scope),
    ]);
    if (rows.length > SUPPORT_REPORT_MAX_TICKETS) {
      throw new BadRequestException({
        message: "Choose a shorter period to include at most 10,000 tickets",
        code: "Helpdesk:REPORT_PERIOD_TOO_LARGE",
      });
    }
    const openedByCategory = Object.fromEntries(
      SupportTicketCategorySchema.options.map((category) => [
        category,
        rows.filter((row) => row.category === category).length,
      ])
    ) as SupportReport["openedByCategory"];
    const counts = { within: 0, after: 0, awaiting: 0, overdue: 0 };
    for (const row of rows) {
      if (!row.responseDueAt) {
        continue;
      }
      const due = row.responseDueAt.getTime();
      if (row.respondedAt) {
        counts[row.respondedAt.getTime() <= due ? "within" : "after"] += 1;
      } else {
        counts[now.getTime() > due ? "overdue" : "awaiting"] += 1;
      }
    }
    return {
      from: parsed.data.from,
      to: parsed.data.to,
      generatedAt: now.toISOString(),
      responseTargetHours: settings.responseTargetHours,
      opened: rows.length,
      openedByCategory,
      resolved,
      respondedWithinTarget: counts.within,
      respondedAfterTarget: counts.after,
      awaitingWithinTarget: counts.awaiting,
      awaitingOverdue: counts.overdue,
      medianFirstResponseMinutes: medianResponseMinutes(rows),
      openNow,
      overdueNow,
      unassignedNow,
    };
  }
}

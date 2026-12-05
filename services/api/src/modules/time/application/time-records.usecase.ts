import { Inject, Injectable } from "@nestjs/common";
import {
  TimeMonthQuerySchema,
  type TimeMonthView,
  type TimeStaffOverview,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { monthOf } from "../domain/time-zone";
import type { TimeCorrection, TimeRecord } from "@corely/contracts";
import {
  correctionTargetsIn,
  deriveEffectiveRecords,
  evaluateRecords,
  evaluationWindow,
  summarizeDays,
} from "../domain/working-time";
import {
  TIME_PERMISSIONS as P,
  TimeAccessService,
  type TimeAuthorization,
} from "./time-access.service";
import {
  TIME_REPOSITORY,
  type TimeRange,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_SOURCE_CONNECTION,
  type TimeSourceConnectionPort,
} from "./ports/time-source-connection.port";
import { freshnessOf, monthView } from "./time-views";

/** Read models: the employee's own month and the reviewer's staff overview/detail. */
@Injectable()
export class TimeRecordsUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_SOURCE_CONNECTION) private readonly connections: TimeSourceConnectionPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async myMonth(query: unknown, ctx: UseCaseContext): Promise<TimeMonthView> {
    const auth = await this.access.authorize(ctx, [P.selfRead]);
    const staff = await this.access.ownStaff(auth);
    return this.month(auth, staff, query, {
      canCorrect: auth.can(P.selfCorrect),
      // The requester always sees their own reasons and decision notes.
      showPrivate: () => true,
    });
  }

  async staffMonth(staffId: string, query: unknown, ctx: UseCaseContext): Promise<TimeMonthView> {
    const auth = await this.access.authorize(ctx, [P.recordsRead]);
    const staff = await this.access.staffMember(auth.scope, staffId);
    const reviewer = auth.can(P.correctionsReview);
    return this.month(auth, staff, query, {
      canCorrect: false,
      showPrivate: (correction) => reviewer || correction.requestedBy === auth.userId,
    });
  }

  async overview(query: unknown, ctx: UseCaseContext): Promise<TimeStaffOverview> {
    const auth = await this.access.authorize(ctx, [P.recordsRead]);
    const { month: requested } = TimeMonthQuerySchema.parse(query ?? {});
    const timeZone = await this.access.timeZone(auth.scope);
    const month = requested ?? monthOf(this.clock.now().getTime(), timeZone);
    const window = evaluationWindow(month, timeZone);
    const [staff, pending, approved, links, state, connection] = await Promise.all([
      this.access.listStaff(auth.scope),
      this.repo.correctionsByStatus(auth.scope, "pending"),
      this.repo.correctionsByStatus(auth.scope, "approved"),
      this.repo.links(auth.scope),
      this.repo.sourceState(auth.scope),
      this.connections.get(auth.scope.tenantId, auth.scope.workspaceId),
    ]);
    const corrections = [...pending, ...approved];
    const records = await this.windowRecords(
      auth.scope,
      window,
      corrections,
      this.repo.recordsBetween(auth.scope, window)
    );
    const linked = new Set(links.map((link) => link.staffId));
    const evaluated = evaluateRecords(
      deriveEffectiveRecords(records, corrections),
      timeZone
    ).filter((record) => record.workDate.startsWith(month));
    const items = staff
      .filter((member) => !member.archivedAt || evaluated.some((r) => r.staffId === member.id))
      .map((member) => {
        const own = evaluated.filter((record) => record.staffId === member.id);
        const summary = summarizeDays(own);
        return {
          staffId: member.id,
          displayName: member.displayName,
          linked: linked.has(member.id),
          workedSeconds: summary.workedSeconds,
          breakSeconds: summary.breakSeconds,
          flaggedRecords: own.filter((record) =>
            record.flags.some((flag) => flag !== "crossesMidnight")
          ).length,
          pendingCorrections: corrections.filter(
            (correction) => correction.staffId === member.id && correction.status === "pending"
          ).length,
        };
      })
      .sort(
        (a, b) => a.displayName.localeCompare(b.displayName) || a.staffId.localeCompare(b.staffId)
      );
    return {
      month,
      timeZone,
      freshness: freshnessOf(connection, state),
      pendingCorrections: corrections.filter((correction) => correction.status === "pending")
        .length,
      canReview: auth.can(P.correctionsReview),
      items,
    };
  }

  private async month(
    auth: TimeAuthorization,
    staff: { id: string; displayName: string },
    query: unknown,
    options: {
      canCorrect: boolean;
      showPrivate: Parameters<typeof monthView>[0]["showPrivate"];
    }
  ): Promise<TimeMonthView> {
    const { month: requested } = TimeMonthQuerySchema.parse(query ?? {});
    const timeZone = await this.access.timeZone(auth.scope);
    const now = this.clock.now();
    const month = requested ?? monthOf(now.getTime(), timeZone);
    const window = evaluationWindow(month, timeZone);
    const [corrections, links, state, connection] = await Promise.all([
      this.repo.correctionsForStaff(auth.scope, staff.id),
      this.repo.links(auth.scope),
      this.repo.sourceState(auth.scope),
      this.connections.get(auth.scope.tenantId, auth.scope.workspaceId),
    ]);
    const records = (
      await this.windowRecords(
        auth.scope,
        window,
        corrections,
        this.repo.recordsForStaffBetween(auth.scope, staff.id, window)
      )
    ).filter((record) => record.staffId === staff.id);
    return monthView({
      staff: { id: staff.id, displayName: staff.displayName },
      month,
      timeZone,
      linked: links.some((link) => link.staffId === staff.id),
      records,
      corrections,
      freshness: freshnessOf(connection, state),
      canCorrect: options.canCorrect,
      showPrivate: options.showPrivate,
      now: now.toISOString(),
    });
  }

  /** Records in the bounded window plus records that corrections move into it. */
  private async windowRecords(
    scope: TimeScope,
    window: TimeRange,
    corrections: TimeCorrection[],
    inWindow: Promise<TimeRecord[]>
  ): Promise<TimeRecord[]> {
    const records = await inWindow;
    const loaded = new Set(records.map((record) => record.id));
    const missing = correctionTargetsIn(corrections, window).filter((id) => !loaded.has(id));
    return [...records, ...(await this.repo.recordsByIds(scope, missing))];
  }
}

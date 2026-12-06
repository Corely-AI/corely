import { Inject, Injectable } from "@nestjs/common";
import {
  TimeMonthQuerySchema,
  type TimeMonthView,
  type TimeStaffOverview,
  type TimeStaffMonthView,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { evaluatePeriod } from "../domain/time-period";
import { monthOf } from "../domain/time-zone";
import {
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
import { TIME_REPOSITORY, type TimeRepositoryPort } from "./ports/time-repository.port";
import { staffWindowRecords, withCorrectionTargets } from "./time-month-records";
import {
  TIME_SOURCE_CONNECTION,
  type TimeSourceConnectionPort,
} from "./ports/time-source-connection.port";
import { TimePeriodsUseCase } from "./time-periods.usecase";
import { freshnessOf, monthView } from "./time-views";

/** Read models: the employee's own month and the reviewer's staff overview/detail. */
@Injectable()
export class TimeRecordsUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_SOURCE_CONNECTION) private readonly connections: TimeSourceConnectionPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly periods: TimePeriodsUseCase
  ) {}

  async myMonth(query: unknown, ctx: UseCaseContext): Promise<TimeMonthView> {
    const auth = await this.access.authorize(ctx, [P.selfRead]);
    const staff = await this.access.ownStaff(auth);
    const { details } = await this.month(auth, staff, query, {
      canCorrect: auth.can(P.selfCorrect),
      showPrivate: (correction) =>
        auth.can(P.correctionsReview) || correction.requestedBy === auth.userId,
    });
    return details;
  }

  async staffMonth(
    staffId: string,
    query: unknown,
    ctx: UseCaseContext
  ): Promise<TimeStaffMonthView> {
    const auth = await this.access.authorize(ctx, [P.recordsRead]);
    const staff = await this.access.staffMember(auth.scope, staffId);
    const reviewer = auth.can(P.correctionsReview);
    const { details, effective, views, corrections } = await this.month(auth, staff, query, {
      canCorrect: false,
      showPrivate: (correction) => reviewer || correction.requestedBy === auth.userId,
    });
    const { month, timeZone } = details;
    const evaluation = evaluatePeriod({ staffId, month, timeZone, effective, views, corrections });
    const period = await this.periods.staffReview(auth, staffId, month, { timeZone, evaluation });
    return { ...details, period };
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
    const records = await withCorrectionTargets(
      this.repo,
      auth.scope,
      window,
      corrections,
      await this.repo.recordsBetween(auth.scope, window)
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
  ) {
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
    const records = await staffWindowRecords(this.repo, auth.scope, staff.id, window, corrections);
    const effective = deriveEffectiveRecords(records, corrections);
    const views = evaluateRecords(effective, timeZone);
    const details = monthView({
      staff: { id: staff.id, displayName: staff.displayName },
      month,
      timeZone,
      linked: links.some((link) => link.staffId === staff.id),
      views,
      corrections,
      freshness: freshnessOf(connection, state),
      canCorrect: options.canCorrect,
      showPrivate: options.showPrivate,
      now: now.toISOString(),
    });
    return { details, effective, views, corrections };
  }
}

import { ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  ApproveTimePeriodSchema,
  ReturnTimePeriodSchema,
  TimeMonthQuerySchema,
  TimeMonthSchema,
  type TimeEvent,
  type TimePeriod,
  type TimePeriodList,
  type TimePeriodView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  approvePeriod,
  latestReturn,
  openPeriod,
  returnPeriod,
  snapshotId,
} from "../domain/time-period";
import { monthOf } from "../domain/time-zone";
import {
  TIME_PERMISSIONS as P,
  TimeAccessService,
  type TimeAuthorization,
} from "./time-access.service";
import { TIME_PERIOD_PERMISSIONS as PP, toPeriodHttpError } from "./time-period-access";
import { TimePeriodStateService, periodMetadata } from "./time-period-state.service";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_PERIOD_REPOSITORY,
  type TimePeriodRepositoryPort,
} from "./ports/time-period-repository.port";

const REVIEW = [P.recordsRead, PP.periodsReview];
type EvaluatedMonth = Awaited<ReturnType<TimePeriodStateService["evaluateMonth"]>>;

/**
 * Period review: approve (immutable snapshot) or return (with a note) one staff member's month.
 * Reviewers never review their own period; every command is idempotent and revalidated inside
 * the workspace-locked transaction.
 */
@Injectable()
export class TimePeriodsUseCase {
  constructor(
    private readonly access: TimeAccessService,
    private readonly state: TimePeriodStateService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(TIME_PERIOD_REPOSITORY) private readonly periods: TimePeriodRepositoryPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** The employee's own period; the return note is visible to them. */
  async myPeriod(query: unknown, ctx: UseCaseContext): Promise<TimePeriodView> {
    const auth = await this.access.authorize(ctx, [P.selfRead]);
    const staff = await this.access.ownStaff(auth);
    const month = await this.month(auth.scope, query);
    return this.view(auth.scope, staff.id, month, {
      canReview: false,
      ownPeriod: true,
      showNotes: true,
    });
  }

  async staffPeriod(staffId: string, month: unknown, ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx, [P.recordsRead]);
    const parsed = TimeMonthSchema.parse(month);
    await this.access.staffMember(auth.scope, staffId);
    return this.staffReview(auth, staffId, parsed);
  }

  /** Use the evaluation that produced the staff month when projecting its review controls. */
  async staffReview(
    auth: TimeAuthorization,
    staffId: string,
    month: string,
    evaluated?: EvaluatedMonth
  ) {
    const own = await this.isOwn(auth, staffId);
    const reviewer = auth.can(PP.periodsReview);
    return this.view(
      auth.scope,
      staffId,
      month,
      {
        canReview: reviewer && !own,
        ownPeriod: own,
        showNotes: reviewer || own,
      },
      undefined,
      evaluated
    );
  }

  /** Stored period states of a month for overview badges (missing staff are open). */
  async list(query: unknown, ctx: UseCaseContext): Promise<TimePeriodList> {
    const auth = await this.access.authorize(ctx, [P.recordsRead]);
    const month = await this.month(auth.scope, query);
    const timeZone = await this.access.timeZone(auth.scope);
    const stored = await this.periods.periodsForMonth(auth.scope, month);
    const periods = await this.state.reconcileZone(auth.scope, stored, timeZone);
    const latest = periods
      .filter((period) => period.latestApprovalVersion > 0)
      .map((period) => snapshotId(period.staffId, month, period.latestApprovalVersion));
    const exported = await this.periods.exportedBatchIds(auth.scope, latest);
    return {
      month,
      items: periods
        .sort((a, b) => a.staffId.localeCompare(b.staffId))
        .map((period) => ({
          staffId: period.staffId,
          status: period.status,
          version: period.version,
          latestApprovalVersion: period.latestApprovalVersion,
          exported:
            period.latestApprovalVersion > 0 &&
            exported.has(snapshotId(period.staffId, month, period.latestApprovalVersion)),
        })),
    };
  }

  approve(
    staffId: string,
    month: unknown,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const parse = () => ApproveTimePeriodSchema.parse(body);
    return this.command(
      "approve",
      staffId,
      month,
      parse,
      key,
      ctx,
      async (auth, period, tx, input) => {
        const { evaluation } = await this.state.evaluateMonth(
          auth.scope,
          staffId,
          period.month,
          tx
        );
        const { period: next, snapshot } = approvePeriod(period, evaluation, input, {
          workspaceId: auth.scope.workspaceId,
          reviewerUserId: auth.userId,
          ownPeriod: await this.isOwn(auth, staffId, tx),
          now: this.clock.now().toISOString(),
        });
        await this.periods.createSnapshot(auth.scope, snapshot, tx);
        return {
          next,
          event: {
            eventType: "time.period.approved",
            payload: {
              ...periodMetadata(next),
              snapshotId: snapshot.id,
              snapshotHash: snapshot.snapshotHash,
              workedSeconds: snapshot.content.workedSeconds,
              breakSeconds: snapshot.content.breakSeconds,
              acknowledgedWarnings: snapshot.acknowledgedWarnings.length,
            },
          },
        };
      }
    );
  }

  return(
    staffId: string,
    month: unknown,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const parse = () => ReturnTimePeriodSchema.parse(body);
    return this.command(
      "return",
      staffId,
      month,
      parse,
      key,
      ctx,
      async (auth, period, tx, input) => {
        const next = returnPeriod(period, input, {
          reviewerUserId: auth.userId,
          ownPeriod: await this.isOwn(auth, staffId, tx),
          now: this.clock.now().toISOString(),
        });
        // The note is stored in the period history only; audit and outbox never carry it.
        return {
          next,
          event: { eventType: "time.period.returned", payload: periodMetadata(next) },
        };
      }
    );
  }

  private async command<T>(
    kind: "approve" | "return",
    staffId: string,
    rawMonth: unknown,
    parse: () => T,
    key: string | undefined,
    ctx: UseCaseContext,
    apply: (
      auth: TimeAuthorization,
      period: TimePeriod,
      tx: TransactionContext,
      input: T
    ) => Promise<{
      next: TimePeriod;
      event: TimeEvent<"time.period.approved" | "time.period.returned">;
    }>
  ): Promise<TimePeriodView> {
    const initial = await this.access.authorize(ctx, REVIEW);
    const month = TimeMonthSchema.parse(rawMonth);
    const input = parse();
    const { commandKey, fingerprint } = this.access.commandIdentity(
      `period.${kind}`,
      { staffId, month, input },
      key,
      initial.userId
    );
    const options = { canReview: true, ownPeriod: false, showNotes: true };
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(ctx, REVIEW, tx);
        const replay = await this.repo.replay(auth.scope, commandKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException("Idempotency key already used");
          }
          return this.view(auth.scope, staffId, month, options, tx);
        }
        await this.access.staffMember(auth.scope, staffId, tx);
        const period =
          (await this.periods.period(auth.scope, staffId, month, tx)) ??
          openPeriod(auth.scope.workspaceId, staffId, month);
        const { next, event } = await apply(auth, period, tx, input);
        await this.periods.savePeriod(auth.scope, next, tx);
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.userId,
            action: event.eventType,
            entityType: "TimePeriod",
            entityId: next.id,
            metadata: event.payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { ...event, tenantId: auth.scope.tenantId, correlationId: ctx.correlationId },
          tx
        );
        await this.repo.saveReplay(
          auth.scope,
          commandKey,
          { fingerprint, result: { periodId: next.id, version: next.version } },
          tx
        );
        return this.view(auth.scope, staffId, month, options, tx);
      });
    } catch (error) {
      throw toPeriodHttpError(error);
    }
  }

  private async view(
    scope: TimeScope,
    staffId: string,
    month: string,
    options: { canReview: boolean; ownPeriod: boolean; showNotes: boolean },
    tx?: TransactionContext,
    evaluated?: EvaluatedMonth
  ): Promise<TimePeriodView> {
    const { timeZone, evaluation } =
      evaluated ?? (await this.state.evaluateMonth(scope, staffId, month, tx));
    const stored = await this.periods.period(scope, staffId, month, tx);
    const [period] =
      !tx && stored
        ? await this.state.reconcileZone(scope, [stored], timeZone)
        : [stored ?? openPeriod(scope.workspaceId, staffId, month)];
    const snapshot =
      period.latestApprovalVersion > 0
        ? await this.periods.snapshot(
            scope,
            snapshotId(staffId, month, period.latestApprovalVersion),
            tx
          )
        : null;
    const exportedBatchId = snapshot ? await this.state.exportCoverage(scope, snapshot, tx) : null;
    const returned = latestReturn(period);
    return {
      staffId,
      month,
      timeZone,
      status: period.status,
      version: period.version,
      contentHash: evaluation.contentHash,
      workedSeconds: evaluation.content.workedSeconds,
      breakSeconds: evaluation.content.breakSeconds,
      blockers: evaluation.blockers,
      warnings: evaluation.warnings,
      latestApproval: snapshot
        ? {
            approvalVersion: snapshot.approvalVersion,
            snapshotId: snapshot.id,
            snapshotHash: snapshot.snapshotHash,
            approvedBy: snapshot.approvedBy,
            approvedAt: snapshot.approvedAt,
            workedSeconds: snapshot.content.workedSeconds,
            breakSeconds: snapshot.content.breakSeconds,
            exportedBatchId,
          }
        : null,
      returnNote: returned && options.showNotes ? returned.note : null,
      returnedAt: returned?.at ?? null,
      history: period.history.map((item) => ({
        ...item,
        note: options.showNotes ? item.note : null,
      })),
      canReview: options.canReview,
      ownPeriod: options.ownPeriod,
    };
  }

  private async month(scope: TimeScope, query: unknown) {
    const { month } = TimeMonthQuerySchema.parse(query ?? {});
    return month ?? monthOf(this.clock.now().getTime(), await this.access.timeZone(scope));
  }

  /** Own period: the staff profile is linked to the caller's account (archived profiles too). */
  private isOwn(auth: TimeAuthorization, staffId: string, tx?: TransactionContext) {
    return this.access.isOwnStaff(auth, staffId, tx);
  }
}

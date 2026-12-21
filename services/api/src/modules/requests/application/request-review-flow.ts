import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  DecideOperationalRequestSchema,
  SubmitOperationalRequestDraftSchema,
  isShiftRequestKind,
  type OperationalRequest,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { StaffAbsenceUseCase } from "../../people/public";
import type { RequestCore } from "./request-core";
import type { OperationalRequestRecord } from "./request-record";
import {
  ApplyRequestInputSchema,
  appendReview,
  canApplyRecord,
  digest,
  failedApplication,
  followingDay,
  idKeySchema,
  nextVersion,
  type MutationKind,
  type RequestAuthorization,
} from "./request-support";

type Outcome = { record: OperationalRequestRecord; kinds: MutationKind[] };

interface Attempt {
  initial: RequestAuthorization;
  id: string;
  commandKey: string;
  fingerprint: string;
  ctx: UseCaseContext;
  ready: (record: OperationalRequestRecord) => boolean;
  stale: string;
  /** Call `started()` right before handing off to the owning module. */
  succeed: (
    record: OperationalRequestRecord,
    tx: TransactionContext,
    started: () => void
  ) => Promise<Outcome>;
  fail: (record: OperationalRequestRecord, error: unknown) => Outcome;
}

/**
 * Reviewer decisions and the apply hand-off to the owning module: People for absences, Shifts
 * for claims and swaps. A refused hand-off rolls back and is then recorded as a failed
 * application in a second transaction, so the request keeps its history.
 */
export class RequestReviewFlow {
  constructor(
    private readonly core: RequestCore,
    private readonly absences: StaffAbsenceUseCase
  ) {}

  async decide(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const initial = await this.core.authorize(ctx);
    const input = DecideOperationalRequestSchema.parse(raw);
    const status = { APPROVE: "APPROVED", RETURN: "RETURNED", REJECT: "REJECTED" } as const;
    const decided = (record: OperationalRequestRecord) => {
      const next = nextVersion(record);
      return {
        ...next,
        status: status[input.decision],
        review: appendReview(record, {
          action: input.decision,
          note: input.note,
          at: next.updatedAt,
          version: next.version,
        }),
      };
    };
    return this.attempt({
      initial,
      id,
      ctx,
      commandKey: digest([initial.userId, idKeySchema.parse(key)]),
      fingerprint: digest(["decide", id, input]),
      ready: (record) => record.status === "SUBMITTED" && record.version === input.version,
      stale: "The request changed. Reload it before deciding.",
      succeed: async (record, tx, started) => {
        const next = decided(record);
        if (input.decision === "APPROVE" && record.kind === "CASH_BOOKKEEPING") {
          const cash = this.core.deps.cashBookkeeping;
          if (!cash) {
            throw new ServiceUnavailableException("Cash Management is unavailable");
          }
          const cashDraft = await cash.approve(
            initial.scope,
            record,
            input.cashDraftId,
            input.allowPossibleDuplicate === true,
            ctx,
            tx
          );
          return {
            record: { ...next, cashDraft, application: { status: "APPLIED", at: next.updatedAt } },
            kinds: ["decide", "apply"],
          };
        }
        if (input.decision !== "APPROVE" || !isShiftRequestKind(record.kind)) {
          const application = input.decision === "APPROVE" && record.kind === "ABSENCE";
          return {
            record: { ...next, application: application ? { status: "PENDING" } : null },
            kinds: ["decide"],
          };
        }
        // Approving a claim or swap applies it to the roster in the same transaction.
        started();
        await this.applyShiftChange(record, ctx, tx);
        return {
          record: { ...next, application: { status: "APPLIED", at: next.updatedAt } },
          kinds: ["decide", "apply"],
        };
      },
      fail: (record, error) => ({
        record: { ...decided(record), application: failedApplication(record, error) },
        kinds: ["decide", "apply-failed"],
      }),
    });
  }

  async apply(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const initial = await this.core.authorize(ctx);
    const input = ApplyRequestInputSchema.parse(raw);
    return this.attempt({
      initial,
      id,
      ctx,
      commandKey: digest([initial.userId, idKeySchema.parse(key)]),
      fingerprint: digest(["apply", id, input]),
      ready: (record) => canApplyRecord(record) && record.version === input.version,
      stale: "The approved request changed. Reload it before applying.",
      succeed: async (record, tx, started) => {
        const next = nextVersion(record);
        const applied = { status: "APPLIED" as const, at: next.updatedAt };
        if (isShiftRequestKind(record.kind)) {
          started();
          await this.applyShiftChange(record, ctx, tx);
          return { record: { ...next, application: applied }, kinds: ["apply"] };
        }
        const draft = SubmitOperationalRequestDraftSchema.parse(record.draft);
        if (draft.kind !== "ABSENCE" || !draft.firstDay || !draft.lastDay) {
          throw new ConflictException("The approved absence is incomplete");
        }
        if (!("timezone" in input)) {
          throw new BadRequestException("Choose the time zone of the absence");
        }
        started();
        const applicationAbsenceId = await this.absences.applyReviewedAbsence(
          record.requesterStaffId,
          record.requesterUserId,
          {
            range: {
              kind: "full-day",
              startDate: draft.firstDay,
              endDate: followingDay(draft.lastDay),
              timezone: input.timezone,
            },
            reason: draft.reason,
            notes: null,
          },
          `request-${record.id}-${record.version}`,
          ctx,
          tx
        );
        return {
          record: { ...next, applicationAbsenceId, application: applied },
          kinds: ["apply"],
        };
      },
      fail: (record, error) => ({
        record: { ...nextVersion(record), application: failedApplication(record, error) },
        kinds: ["apply-failed"],
      }),
    });
  }

  /** Hands the approved request to Shifts inside this transaction (Shifts locks, then People). */
  private async applyShiftChange(
    record: OperationalRequestRecord,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const shifts = this.core.deps.shiftChanges;
    if (!shifts) {
      throw new ServiceUnavailableException("Shifts is not available");
    }
    await shifts.applyApproved(
      {
        requestId: record.id,
        requestVersion: record.version,
        requesterStaffId: record.requesterStaffId,
        draft: record.draft,
      },
      ctx,
      tx
    );
  }

  private async attempt(attempt: Attempt): Promise<OperationalRequest> {
    const { initial, id, commandKey, fingerprint, ctx } = attempt;
    const prepare = async (tx: TransactionContext, stale: string) => {
      const auth = await this.core.authorize(ctx, tx);
      const record = await this.core.requireReviewer(auth, id, tx);
      const replay = await this.core.reviewReplay(auth, commandKey, fingerprint, tx);
      if (!replay && !attempt.ready(record)) {
        throw new ConflictException(stale);
      }
      return { auth, record, replay };
    };
    let attempted = false;
    try {
      return await this.core.repo.transaction(initial.scope, async (tx) => {
        const { auth, record, replay } = await prepare(tx, attempt.stale);
        if (replay) {
          return this.core.project({ ...replay, procedureId: record.procedureId }, ctx, auth, tx);
        }
        const outcome = await attempt.succeed(record, tx, () => {
          attempted = true;
        });
        return this.core.saveReviewMutation(
          auth,
          outcome.record,
          outcome.kinds,
          commandKey,
          fingerprint,
          ctx,
          tx
        );
      });
    } catch (error) {
      if (!attempted) {
        throw error;
      }
      return this.core.repo.transaction(initial.scope, async (tx) => {
        const retry = attempt.stale.replace("before deciding", "before retrying");
        const { auth, record, replay } = await prepare(tx, retry.replace("applying", "retrying"));
        if (replay) {
          return this.core.project({ ...replay, procedureId: record.procedureId }, ctx, auth, tx);
        }
        const outcome = attempt.fail(record, error);
        return this.core.saveReviewMutation(
          auth,
          outcome.record,
          outcome.kinds,
          commandKey,
          fingerprint,
          ctx,
          tx
        );
      });
    }
  }
}

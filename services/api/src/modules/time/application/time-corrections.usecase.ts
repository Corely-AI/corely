import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  DecideTimeCorrectionSchema,
  RequestTimeCorrectionSchema,
  TimeCorrectionSchema,
  type TimeCorrection,
  type TimeCorrectionInbox,
  type TimeCorrectionView,
  type TimeEvent,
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
import { decideCorrection, requestCorrection } from "../domain/time-correction";
import { deriveEffectiveRecords, manualRecordId } from "../domain/working-time";
import { TIME_PERMISSIONS as P, TimeAccessService, toHttpError } from "./time-access.service";
import {
  TIME_REPOSITORY,
  type TimeRepositoryPort,
  type TimeScope,
} from "./ports/time-repository.port";
import {
  TIME_SOURCE_CONNECTION,
  type TimeSourceConnectionPort,
} from "./ports/time-source-connection.port";
import { correctionView } from "./time-views";
import { TimePeriodStateService } from "./time-period-state.service";

const replayResult = (value: unknown) =>
  typeof value === "object" && value !== null && "correctionId" in value
    ? String((value as { correctionId: unknown }).correctionId)
    : null;

/** Employee correction requests and reviewer decisions, append-only and idempotent. */
@Injectable()
export class TimeCorrectionsUseCase {
  constructor(
    private readonly access: TimeAccessService,
    @Inject(TIME_REPOSITORY) private readonly repo: TimeRepositoryPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(TIME_SOURCE_CONNECTION) private readonly connections: TimeSourceConnectionPort,
    private readonly periods: TimePeriodStateService
  ) {}

  async request(body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const required = [P.selfRead, P.selfCorrect];
    const initial = await this.access.authorize(ctx, required);
    const input = RequestTimeCorrectionSchema.parse(body);
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "request",
      input,
      key,
      initial.userId
    );
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(ctx, required, tx);
        const staff = await this.access.ownStaff(auth, tx);
        const timeZone = await this.access.timeZone(auth.scope);
        const replayed = await this.replayed(auth.scope, commandKey, fingerprint, tx);
        if (replayed) {
          if (replayed.staffId !== staff.id) {
            throw new ConflictException("Idempotency key already used");
          }
          return correctionView(replayed, staff.displayName, timeZone, true);
        }
        const [records, corrections] = await Promise.all([
          input.kind === "add"
            ? Promise.resolve([])
            : this.ownedRecords(auth.scope, staff.id, input.recordId, tx),
          this.repo.correctionsForStaff(auth.scope, staff.id, tx),
        ]);
        const target =
          input.kind === "add"
            ? null
            : (deriveEffectiveRecords(records, corrections).find(
                (record) => record.id === input.recordId
              ) ?? null);
        if (target?.record) {
          const { providerUserId, providerWorkspaceId } = target.record;
          const [connection, links] = await Promise.all([
            this.connections.get(auth.scope.tenantId, auth.scope.workspaceId, tx),
            this.repo.links(auth.scope, tx),
          ]);
          if (
            providerWorkspaceId === connection?.clockifyWorkspaceId &&
            links.some(
              (link) => link.providerUserId === providerUserId && link.staffId !== staff.id
            )
          ) {
            throw new ConflictException(
              "The source record is being reassigned to another staff member"
            );
          }
        }
        const correction = requestCorrection(input, target, {
          id: randomUUID(),
          workspaceId: auth.scope.workspaceId,
          staffId: staff.id,
          requestedBy: auth.userId,
          now: this.clock.now().toISOString(),
        });
        await this.repo.saveCorrection(auth.scope, correction, tx);
        // Audit metadata never contains the private reason.
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.userId,
            action: "time.correction.requested",
            entityType: "TimeCorrection",
            entityId: correction.id,
            metadata: this.metadata(correction),
          },
          tx
        );
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, result: correction }, tx);
        return correctionView(correction, staff.displayName, timeZone, true);
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  async inbox(ctx: UseCaseContext): Promise<TimeCorrectionInbox> {
    const auth = await this.access.authorize(ctx, [P.recordsRead, P.correctionsReview]);
    const [corrections, staff, timeZone] = await Promise.all([
      this.repo.correctionsByStatus(auth.scope, "pending"),
      this.access.listStaff(auth.scope),
      this.access.timeZone(auth.scope),
    ]);
    const names = new Map(staff.map((member) => [member.id, member.displayName]));
    return {
      // Own requests are excluded: a reviewer can never decide their own correction.
      items: corrections
        .filter((item) => item.status === "pending" && item.requestedBy !== auth.userId)
        .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id))
        .map((item) => correctionView(item, names.get(item.staffId) ?? "", timeZone, true)),
      evaluatedAt: this.clock.now().toISOString(),
    };
  }

  async decide(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<TimeCorrectionView> {
    const required = [P.recordsRead, P.correctionsReview];
    const initial = await this.access.authorize(ctx, required);
    const input = DecideTimeCorrectionSchema.parse(body);
    const { commandKey, fingerprint } = this.access.commandIdentity(
      "decide",
      { id, input },
      key,
      initial.userId
    );
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(ctx, required, tx);
        const timeZone = await this.access.timeZone(auth.scope);
        const replayed = await this.replayed(auth.scope, commandKey, fingerprint, tx);
        if (replayed) {
          const member = await this.access.staffMember(auth.scope, replayed.staffId, tx);
          return correctionView(replayed, member.displayName, timeZone, true);
        }
        const current = await this.repo.correction(auth.scope, id, tx);
        if (!current || current.workspaceId !== auth.scope.workspaceId) {
          throw new NotFoundException("Correction not found");
        }
        const member = await this.access.staffMember(auth.scope, current.staffId, tx);
        const decided = decideCorrection(current, input, auth.userId, this.now());
        if (decided.status === "approved" && decided.recordId) {
          const [records, corrections] = await Promise.all([
            this.ownedRecords(auth.scope, decided.staffId, decided.recordId, tx),
            this.repo.correctionsForStaff(auth.scope, decided.staffId, tx),
          ]);
          const target = deriveEffectiveRecords(records, corrections).find(
            (record) => record.id === decided.recordId
          );
          if (!target || target.staffId !== decided.staffId) {
            throw new NotFoundException("Time record not found");
          }
          if (target.voided) {
            throw new ConflictException("The record was voided; reload before deciding");
          }
          decided.decisionSequence =
            corrections.reduce(
              (latest, correction) =>
                correction.recordId === decided.recordId
                  ? Math.max(latest, correction.decisionSequence ?? 0)
                  : latest,
              0
            ) + 1;
        }
        await this.repo.saveCorrection(auth.scope, decided, tx);
        if (decided.status === "approved") {
          // TIME-03: an approved correction reopens an approved period whose content changed.
          await this.periods.reopenChanged(
            auth.scope,
            [
              {
                staffId: decided.staffId,
                recordIds: [decided.recordId ?? manualRecordId(decided.id)],
                instants: [decided.original?.startAt, decided.proposed?.startAt].filter(
                  (value): value is string => Boolean(value)
                ),
              },
            ],
            "correctionApproved",
            { userId: auth.userId, correlationId: ctx.correlationId },
            tx
          );
        }
        const event: TimeEvent<"time.correction.decided"> = {
          eventType: "time.correction.decided",
          payload: {
            ...this.metadata(decided),
            status: decided.status,
            decidedAt: decided.decidedAt,
          },
        };
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.userId,
            action: `time.correction.${decided.status}`,
            entityType: "TimeCorrection",
            entityId: decided.id,
            metadata: event.payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { ...event, tenantId: auth.scope.tenantId, correlationId: ctx.correlationId },
          tx
        );
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, result: decided }, tx);
        return correctionView(decided, member.displayName, timeZone, true);
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  private now() {
    return this.clock.now().toISOString();
  }

  /** The target record only, and only when it belongs to the staff member. */
  private async ownedRecords(
    scope: TimeScope,
    staffId: string,
    recordId: string,
    tx: TransactionContext
  ) {
    return (await this.repo.recordsByIds(scope, [recordId], tx)).filter(
      (record) => record.staffId === staffId
    );
  }

  private metadata(correction: TimeCorrection) {
    return {
      workspaceId: correction.workspaceId,
      correctionId: correction.id,
      staffId: correction.staffId,
      recordId: correction.recordId,
      kind: correction.kind,
      status: correction.status,
      version: correction.version,
      basedOnRevision: correction.basedOnRevision,
      decidedAt: correction.decidedAt,
    };
  }

  private async replayed(
    scope: TimeScope,
    commandKey: string,
    fingerprint: string,
    tx: TransactionContext
  ): Promise<TimeCorrection | null> {
    const replay = await this.repo.replay(scope, commandKey, tx);
    if (!replay) {
      return null;
    }
    if (replay.fingerprint !== fingerprint) {
      throw new ConflictException("Idempotency key already used");
    }
    const stored = TimeCorrectionSchema.safeParse(replay.result);
    if (stored.success) {
      return stored.data;
    }
    const correctionId = replayResult(replay.result);
    if (!correctionId) {
      throw new ConflictException("Idempotency key already used");
    }
    const correction = await this.repo.correction(scope, correctionId, tx);
    if (!correction) {
      throw new NotFoundException("Correction not found");
    }
    return correction;
  }
}

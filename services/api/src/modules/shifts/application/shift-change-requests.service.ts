import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  SHIFTS_APP_ID,
  ShiftRequestDraftSchema,
  ShiftsPermissions,
  type PlannedShift,
  type ShiftRequestContext,
  type ShiftRequestDraft,
  type ShiftRequestShift,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { TenantEntitlementService } from "../../platform/public";
import {
  ShiftRequestRejected,
  applyShiftRequest,
  assertApplicable,
  assertShiftNotStarted,
  shiftProposalAssignments,
} from "../domain/shift-change-request";
import { findShift } from "../domain/roster-period";
import { recordShiftsAudit } from "./roster-support";
import { RosterPublicationsUseCase } from "./roster-publications.usecase";
import { ShiftConflictService } from "./shift-conflict.service";
import { mapRuleViolations } from "./shifts-command-runner";
import { ShiftsAccessService } from "./shifts-access.service";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsScope,
} from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

/** Requesting a claim or swap needs the staff self-service permission. */
const proposePermissions = [ShiftsPermissions.selfRead] as const;
/** Applying one edits and republishes the roster, so the reviewer needs manage and publish. */
const applyPermissions = [
  ShiftsPermissions.rosterRead,
  ShiftsPermissions.rosterManage,
  ShiftsPermissions.rosterPublish,
] as const;

export interface ShiftRequestApplication {
  requestId: string;
  /** Request version the approval acted on; with `requestId` the idempotency key. */
  requestVersion: number;
  requesterStaffId: string;
  draft: unknown;
}

function rejection(error: ShiftRequestRejected): ConflictException {
  return new ConflictException({ message: error.message, code: `Shifts:${error.reason}` });
}

async function asHttp<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await mapRuleViolations(work);
  } catch (error) {
    throw error instanceof ShiftRequestRejected ? rejection(error) : error;
  }
}

const shiftView = (shift: PlannedShift): ShiftRequestShift => ({
  id: shift.id,
  date: shift.date,
  startTime: shift.startTime,
  endTime: shift.endTime,
  startsAt: shift.startsAt,
  endsAt: shift.endsAt,
  label: shift.label,
});

/**
 * Shifts public port for Requests (SHIFT-04). Requests owns the request record and review; this
 * service owns every roster rule. It never reads Requests storage and Requests never reads
 * Shifts storage. All methods run inside the caller's (Requests) transaction.
 */
@Injectable()
export class ShiftChangeRequestsService {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    private readonly access: ShiftsAccessService,
    private readonly entitlements: TenantEntitlementService,
    private readonly conflicts: ShiftConflictService,
    private readonly publications: RosterPublicationsUseCase,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /**
   * Checks a proposal against the publication it references when the requester saves or
   * submits it: the shift is open (claim) or the requester's own (swap), the counterpart is an
   * active colleague who is eligible, and the roster was not republished meanwhile.
   */
  async validateProposal(
    requesterStaffId: string,
    raw: unknown,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<void> {
    const auth = await this.access.authorize(ctx, proposePermissions, tx);
    const draft = ShiftRequestDraftSchema.parse(raw);
    await asHttp(async () => {
      const period = await this.repo.getPeriod(auth.scope, draft.periodId, tx);
      if (!period || period.status === "ARCHIVED") {
        throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The roster period is not available");
      }
      if (period.publishedVersion !== draft.publicationVersion) {
        throw new ShiftRequestRejected("ROSTER_CHANGED", "The roster was republished; reload it");
      }
      const publication = await this.repo.getPublication(
        auth.scope,
        period.id,
        draft.publicationVersion,
        tx
      );
      shiftProposalAssignments({
        draft,
        requesterStaffId,
        shifts: publication?.shifts ?? [],
        eligibility: period.eligibility,
        now: this.clock.now().toISOString(),
      });
      if (draft.kind === "SHIFT_SWAP") {
        const counterpart = await this.directory.get(auth.scope, draft.counterpartStaffId, tx);
        if (!counterpart || counterpart.archivedAt) {
          throw new ShiftRequestRejected("ASSIGNMENT_BLOCKED", "The colleague is not available");
        }
      }
    });
  }

  /** Affected published shifts and participant names, or `unavailable` (Shifts disabled). */
  async describe(
    scope: ShiftsScope,
    requesterStaffId: string,
    raw: unknown,
    tx?: TransactionContext
  ): Promise<ShiftRequestContext> {
    const parsed = ShiftRequestDraftSchema.safeParse(raw);
    const entitlement = await this.entitlements.getTenantEntitlement(scope.tenantId, tx);
    const period = parsed.success
      ? await this.repo.getPeriod(scope, parsed.data.periodId, tx)
      : null;
    if (!parsed.success || !period || !entitlement.isAppEnabled(SHIFTS_APP_ID)) {
      return { state: "unavailable" };
    }
    const draft: ShiftRequestDraft = parsed.data;
    const publication = await this.repo.getPublication(
      scope,
      period.id,
      draft.publicationVersion,
      tx
    );
    const find = (id: string | null) => {
      const shift = id ? publication?.shifts.find((candidate) => candidate.id === id) : undefined;
      return shift ? shiftView(shift) : null;
    };
    const name = async (staffId: string) =>
      (await this.directory.get(scope, staffId, tx))?.displayName ?? null;
    return {
      state: "available",
      periodId: period.id,
      periodName: period.name,
      timezone: period.timezone,
      requestedVersion: draft.publicationVersion,
      currentVersion: period.publishedVersion,
      shift: find(draft.shiftId),
      requesterName: await name(requesterStaffId),
      counterpartName: draft.kind === "SHIFT_SWAP" ? await name(draft.counterpartStaffId) : null,
      counterpartShift: draft.kind === "SHIFT_SWAP" ? find(draft.counterpartShiftId) : null,
    };
  }

  /**
   * Applies an approved claim or swap inside the caller's transaction and publishes the result.
   * Takes the Shifts workspace lock first (People locks only after it), so competing approvals
   * serialize and only the first can still find the shift open. Idempotent per request id and
   * version: a replay returns the earlier result without publishing again.
   */
  async applyApproved(
    input: ShiftRequestApplication,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<{ periodId: string; publishedVersion: number }> {
    const auth = await this.access.authorize(ctx, applyPermissions, tx);
    await this.repo.lock(auth.scope, tx);
    const draft = ShiftRequestDraftSchema.parse(input.draft);
    const key = digest(["shift-request", input.requestId, input.requestVersion]);
    const fingerprint = digest([input.requesterStaffId, draft]);
    const replay = await this.repo.getReplay(auth.scope, key, tx);
    if (replay) {
      const period = await this.repo.getPeriod(auth.scope, replay.reference.id, tx);
      if (replay.fingerprint !== fingerprint || !period?.publishedVersion) {
        throw new ConflictException({
          message: "This request version was already applied differently",
          code: "Shifts:IDEMPOTENCY_KEY_REUSED",
        });
      }
      return { periodId: period.id, publishedVersion: period.publishedVersion };
    }
    return asHttp(async () => {
      const current = await this.repo.getPeriod(auth.scope, draft.periodId, tx);
      if (!current) {
        throw new ShiftRequestRejected("SHIFT_UNAVAILABLE", "The roster period is not available");
      }
      assertApplicable(current, draft);
      await this.directory.lock(auth.scope, tx);
      const now = this.clock.now().toISOString();
      const assignments = shiftProposalAssignments({
        draft,
        requesterStaffId: input.requesterStaffId,
        shifts: current.shifts,
        eligibility: current.eligibility,
        now,
      });
      const changed = applyShiftRequest(current, assignments, now);
      const accepted: string[] = [];
      for (const assignment of assignments) {
        // Same SHIFT-02 rules as a manager assignment, evaluated on the changed roster so an
        // exchange does not overlap with the shift it gives away. The manager's approval
        // acknowledges soft warnings; blocking conflicts refuse the change.
        const conflicts = await this.conflicts.assertAssignment(
          auth.scope,
          changed,
          findShift(changed, assignment.shiftId),
          assignment.staffId,
          true,
          tx
        );
        accepted.push(...conflicts.map((conflict) => conflict.code));
      }
      const checkedAt = this.clock.now().toISOString();
      for (const assignment of assignments) {
        assertShiftNotStarted(findShift(changed, assignment.shiftId), checkedAt);
      }
      const { period, publication } = await this.publications.publishInTransaction(
        auth,
        changed,
        tx,
        ctx.correlationId
      );
      await recordShiftsAudit(
        this.audit,
        auth,
        {
          action: "shifts.request.applied",
          entityType: "RosterPeriod",
          entityId: period.id,
          metadata: {
            requestId: input.requestId,
            requestVersion: input.requestVersion,
            kind: draft.kind,
            shiftIds: assignments.map((assignment) => assignment.shiftId),
            publishedVersion: publication.version,
            acceptedWarnings: [...new Set(accepted)],
          },
        },
        tx
      );
      await this.repo.saveReplay(
        auth.scope,
        key,
        { fingerprint, reference: { kind: "period", id: period.id } },
        tx
      );
      return { periodId: period.id, publishedVersion: publication.version };
    });
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

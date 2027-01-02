import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  AssignTrainingSchema,
  AttestTrainingStepSchema,
  LEARNING_LIMITS,
  ListTrainingAssignmentsQuerySchema,
  TrainingAssignmentVersionCommandSchema,
  type AssignTrainingResult,
  type MyTraining,
  type TrainingAssignOptions,
  type TrainingAssignment,
  type TrainingAssignmentList,
  type TrainingAssignmentView,
  type TrainingPath,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import {
  assignmentStatus,
  attestStep,
  compareAssignments,
  confirmCompletion,
  matchesAssignment,
  newAssignment,
  reassign,
  utcDate,
  withdraw,
} from "../domain/training-assignment";
import { recordAssignment } from "./assignment-audit";
import { AssignmentViews } from "./assignment-views";
import { AssignmentVisibility, type RecordViewer } from "./assignment-visibility";
import {
  LearningAccessService,
  RecordPermissionSets,
  type LearningAuthorization,
} from "./learning-access.service";
import { LearningCommandRunner, staleVersion } from "./learning-command-runner";
import { LearningDirectory } from "./learning-directory";
import {
  LEARNING_REPOSITORY,
  type LearningRepositoryPort,
  type LearningResultReference,
  type LearningScope,
} from "./ports/learning-repository.port";
import { TrainingFollowUps } from "./training-follow-ups";
import { TrainingStepViews } from "./training-step-views";

/**
 * Training assigned to staff and the record of what they completed. A completion is a statement
 * that a step was done: who said so, when, and which published version of the procedure it was.
 * Nothing here scores, grades or rates a person.
 */
@Injectable()
export class TrainingAssignmentsUseCase {
  constructor(
    @Inject(LEARNING_REPOSITORY) private readonly repo: LearningRepositoryPort,
    private readonly access: LearningAccessService,
    private readonly runner: LearningCommandRunner,
    private readonly visibility: AssignmentVisibility,
    private readonly views: AssignmentViews,
    private readonly directory: LearningDirectory,
    private readonly stepViews: TrainingStepViews,
    private readonly followUps: TrainingFollowUps,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Every record for a training owner; direct reports' records for a manager. */
  async list(query: unknown, ctx: UseCaseContext): Promise<TrainingAssignmentList> {
    const auth = await this.access.authorize(ctx, RecordPermissionSets.member);
    const viewer = await this.visibility.viewer(auth);
    if (!viewer.canManage && !RecordPermissionSets.team.every(auth.can)) {
      throw new ForbiddenException("Learning permission required");
    }
    const {
      page = 1,
      pageSize = 25,
      status = "open",
      pathId,
      staffId,
    } = ListTrainingAssignmentsQuerySchema.parse(query);
    const today = utcDate(this.clock.now());
    const paths = await this.pathsById(auth.scope);
    const staff = await this.directory.staffById(auth.scope);
    const isCurrent = (id: string) => staff.get(id)?.archived === false;
    const matches = (await this.repo.listAssignments(auth.scope))
      .filter((assignment) => {
        const path = paths.get(assignment.pathId);
        return (
          path &&
          (viewer.canManage || viewer.reportIds.has(assignment.staffId)) &&
          (!pathId || assignment.pathId === pathId) &&
          (!staffId || assignment.staffId === staffId) &&
          matchesAssignment(assignment, path, status, today, isCurrent(assignment.staffId))
        );
      })
      .sort(compareAssignments(today, paths, isCurrent));
    return {
      items: matches
        .slice((page - 1) * pageSize, page * pageSize)
        .map((assignment) =>
          this.views.item(assignment, this.pathOf(paths, assignment), staff, viewer, today)
        ),
      page,
      pageSize,
      total: matches.length,
      asOf: today,
      access: { canManage: viewer.canManage },
    };
  }

  /** The reader's own training, and records waiting for the reader's confirmation. */
  async mine(ctx: UseCaseContext): Promise<MyTraining> {
    const auth = await this.access.authorize(ctx, RecordPermissionSets.own);
    const viewer = await this.visibility.viewer(auth);
    const today = utcDate(this.clock.now());
    if (!viewer.staffId) {
      return { staffLinked: false, items: [], toConfirm: [], asOf: today };
    }
    const paths = await this.pathsById(auth.scope);
    const staff = await this.directory.staffById(auth.scope);
    const all = (await this.repo.listAssignments(auth.scope)).filter(
      (assignment) => paths.has(assignment.pathId) && !assignment.withdrawnAt
    );
    const project = (assignments: TrainingAssignment[]) =>
      assignments
        .sort(compareAssignments(today, paths))
        .map((assignment) =>
          this.views.item(assignment, this.pathOf(paths, assignment), staff, viewer, today)
        );
    return {
      staffLinked: true,
      items: project(all.filter((assignment) => this.visibility.isOwn(viewer, assignment))),
      toConfirm: project(
        all.filter(
          (assignment) =>
            this.visibility.isReviewer(viewer, assignment) &&
            // Nothing is confirmed for someone who has left.
            staff.get(assignment.staffId)?.archived === false &&
            this.views.mayConfirm(viewer, assignment) &&
            this.pathOf(paths, assignment).status !== "archived" &&
            assignmentStatus(assignment, this.pathOf(paths, assignment)) === "awaitingConfirmation"
        )
      ),
      asOf: today,
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<TrainingAssignmentView> {
    const auth = await this.access.authorize(ctx, RecordPermissionSets.member);
    const viewer = await this.visibility.viewer(auth);
    const { assignment, path } = await this.require(viewer, id);
    return this.views.detail(assignment, path, viewer, utcDate(this.clock.now()), ctx);
  }

  /** Published paths and current staff by name. */
  async assignOptions(ctx: UseCaseContext): Promise<TrainingAssignOptions> {
    const auth = await this.access.authorize(ctx, RecordPermissionSets.manage);
    const staff = await this.directory.staffById(auth.scope);
    return {
      paths: (await this.repo.listPaths(auth.scope))
        .filter((path) => path.status === "published")
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((path) => ({
          id: path.id,
          name: path.name,
          stepCount: path.steps.length,
          reviewer: path.reviewerStaffId ? (staff.get(path.reviewerStaffId) ?? null) : null,
        })),
      staff: [...staff.values()]
        .filter((person) => !person.archived)
        .sort((left, right) => left.displayName.localeCompare(right.displayName)),
    };
  }

  /**
   * Assigns a published path to each chosen staff member. Someone who already has it keeps their
   * assignment unchanged; a withdrawn one is reopened. There is one record per path and person.
   */
  assign(body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { pathId, staffIds, dueDate = null, language = "en" } = AssignTrainingSchema.parse(body);
    const input = { pathId, staffIds, dueDate, language };
    return this.runner.execute<AssignTrainingResult>({
      ctx,
      permissions: RecordPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["assignment.assign", input],
      replay: async (auth, reference, tx) => {
        if (reference.kind !== "assignments") {
          throw new NotFoundException("Training record not found");
        }
        return this.assignResult(auth, reference.ids, reference.created, tx);
      },
      run: async (auth, tx) => {
        const path = await this.repo.getPath(auth.scope, pathId, tx);
        if (!path) {
          throw new NotFoundException("Training path not found");
        }
        const staff = await this.directory.staffById(auth.scope, tx);
        if (staffIds.some((staffId) => staff.get(staffId)?.archived !== false)) {
          throw new LearningRuleViolation(
            "STAFF_NOT_AVAILABLE",
            "Training can be assigned to current staff only"
          );
        }
        const actor = this.context(auth);
        const ids: string[] = [];
        let created = 0;
        let count = await this.repo.countAssignments(auth.scope, tx);
        for (const staffId of staffIds) {
          const existing = await this.repo.findAssignment(auth.scope, path.id, staffId, tx);
          if (existing && !existing.withdrawnAt) {
            ids.push(existing.id);
            continue;
          }
          let assignment: TrainingAssignment;
          if (existing) {
            assignment = await this.followUps.schedule(
              auth,
              reassign(existing, { path, dueDate, language }, actor),
              path,
              ctx,
              tx
            );
            await this.repo.saveAssignment(auth.scope, assignment, tx);
          } else {
            if (count >= LEARNING_LIMITS.assignmentsPerWorkspace) {
              throw new LearningRuleViolation(
                "ASSIGNMENT_LIMIT_REACHED",
                `A workspace can hold at most ${LEARNING_LIMITS.assignmentsPerWorkspace} training records`
              );
            }
            assignment = await this.followUps.schedule(
              auth,
              newAssignment({ id: randomUUID(), path, staffId, dueDate, language }, actor),
              path,
              ctx,
              tx
            );
            await this.repo.createAssignment(auth.scope, assignment, tx);
            count += 1;
          }
          await recordAssignment(
            this.audit,
            auth,
            existing ? "reassigned" : "assigned",
            assignment,
            tx
          );
          ids.push(assignment.id);
          created += 1;
        }
        return {
          result: await this.assignResult(auth, ids, created, tx),
          reference: { kind: "assignments", ids, created },
        };
      },
    });
  }

  /** Takes open training back. A completed record stays as it is. */
  withdraw(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = TrainingAssignmentVersionCommandSchema.parse(body);
    return this.command(ctx, key, ["assignment.withdraw", id, version], id, async (viewer, tx) => {
      const { assignment, path } = await this.open(viewer, id, version, viewer.canManage, tx);
      return { next: withdraw(assignment, path, this.context(viewer.auth)), action: "withdrawn" };
    });
  }

  /**
   * Records that a step was done, by the staff member or by a training owner on their behalf.
   * The person attesting must be able to open the procedure. Its published version is stored and
   * must be the one they were shown.
   */
  attest(id: string, stepId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, procedureVersion: shownVersion } = AttestTrainingStepSchema.parse(body);
    return this.command(
      ctx,
      key,
      ["assignment.attest", id, stepId, version, shownVersion],
      id,
      async (viewer, tx) => {
        const { assignment, path } = await this.open(
          viewer,
          id,
          version,
          (record) => this.views.mayAttest(viewer, record),
          tx
        );
        const step = path.steps.find((candidate) => candidate.id === stepId);
        let procedureVersion: number | null = null;
        if (step?.kind === "procedure") {
          procedureVersion = await this.stepViews.publishedVersion(step.procedureId, ctx, tx);
          if (procedureVersion === null) {
            throw new LearningRuleViolation(
              "STEP_UNAVAILABLE",
              "This procedure is not published, or you cannot open it"
            );
          }
        }
        if (step && procedureVersion !== shownVersion) {
          throw new LearningRuleViolation(
            "PROCEDURE_VERSION_CHANGED",
            "The procedure was published again. Reload and read it before attesting"
          );
        }
        return {
          next: attestStep(
            assignment,
            path,
            { stepId, procedureVersion },
            this.context(viewer.auth)
          ),
          action: "step-attested",
          metadata: { stepId, procedureVersion },
        };
      }
    );
  }

  /**
   * The named reviewer's or a training owner's confirmation that the training is complete. Nobody
   * confirms their own training.
   */
  confirm(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = TrainingAssignmentVersionCommandSchema.parse(body);
    return this.command(ctx, key, ["assignment.confirm", id, version], id, async (viewer, tx) => {
      const { assignment, path } = await this.open(
        viewer,
        id,
        version,
        (record) => this.views.mayConfirm(viewer, record),
        tx
      );
      return {
        next: confirmCompletion(assignment, path, this.context(viewer.auth)),
        action: "confirmed",
      };
    });
  }

  /** Shared shape of the commands that change one assignment. */
  private command(
    ctx: UseCaseContext,
    key: string | undefined,
    fingerprint: unknown,
    id: string,
    change: (
      viewer: RecordViewer,
      tx: TransactionContext
    ) => Promise<{
      next: TrainingAssignment | null;
      action: string;
      metadata?: Record<string, unknown>;
    }>
  ): Promise<TrainingAssignmentView> {
    const reference: LearningResultReference = { kind: "assignment", id };
    const view = async (auth: LearningAuthorization, tx: TransactionContext) => {
      const viewer = await this.visibility.viewer(auth, tx);
      const { assignment, path } = await this.require(viewer, id, tx);
      return this.views.detail(assignment, path, viewer, utcDate(this.clock.now()), ctx, tx);
    };
    return this.runner.execute({
      ctx,
      permissions: RecordPermissionSets.member,
      idempotencyKey: key,
      fingerprint,
      replay: (auth, _reference, tx) => view(auth, tx),
      run: async (auth, tx) => {
        const before = await this.repo.getAssignment(auth.scope, id, tx);
        const { next, action, metadata } = await change(await this.visibility.viewer(auth, tx), tx);
        if (next) {
          await this.repo.saveAssignment(auth.scope, next, tx);
          await recordAssignment(this.audit, auth, action, next, tx, metadata);
          if (next.completedAt && !before?.completedAt) {
            await recordAssignment(this.audit, auth, "completed", next, tx);
          }
        }
        return { result: await view(auth, tx), reference };
      },
    });
  }

  private context(auth: LearningAuthorization) {
    return { now: this.clock.now(), actorUserId: auth.userId };
  }

  private async pathsById(scope: LearningScope, tx?: TransactionContext) {
    return new Map((await this.repo.listPaths(scope, tx)).map((path) => [path.id, path]));
  }

  private pathOf(paths: ReadonlyMap<string, TrainingPath>, assignment: TrainingAssignment) {
    const path = paths.get(assignment.pathId);
    if (!path) {
      throw new NotFoundException("Training path not found");
    }
    return path;
  }

  private async require(viewer: RecordViewer, id: string, tx?: TransactionContext) {
    const { scope } = viewer.auth;
    const assignment = await this.repo.getAssignment(scope, id, tx);
    const path = assignment && (await this.repo.getPath(scope, assignment.pathId, tx));
    if (!assignment || !path || !this.visibility.canSee(viewer, assignment)) {
      // Also the answer for another workspace's record and for one the reader may not see.
      throw new NotFoundException("Training record not found");
    }
    return { assignment, path };
  }

  /**
   * The record for a command. A record the reader cannot see is not found; one they can see but
   * may not change is forbidden; only then does the version they read count.
   */
  private async open(
    viewer: RecordViewer,
    id: string,
    version: number,
    allowed: boolean | ((assignment: TrainingAssignment) => boolean),
    tx: TransactionContext
  ) {
    const found = await this.require(viewer, id, tx);
    if (!(typeof allowed === "function" ? allowed(found.assignment) : allowed)) {
      throw new ForbiddenException("Learning permission required");
    }
    if (found.assignment.version !== version) {
      throw staleVersion();
    }
    return found;
  }

  private async assignResult(
    auth: LearningAuthorization,
    ids: string[],
    created: number,
    tx: TransactionContext
  ): Promise<AssignTrainingResult> {
    const viewer = await this.visibility.viewer(auth, tx);
    const staff = await this.directory.staffById(auth.scope, tx);
    const paths = await this.pathsById(auth.scope, tx);
    const today = utcDate(this.clock.now());
    const items = [];
    for (const id of ids) {
      const assignment = await this.repo.getAssignment(auth.scope, id, tx);
      if (assignment) {
        items.push(
          this.views.item(assignment, this.pathOf(paths, assignment), staff, viewer, today)
        );
      }
    }
    return { items, created, existing: ids.length - created };
  }
}

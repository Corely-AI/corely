import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  ExportTrainingOverviewQuerySchema,
  LEARNING_LIMITS,
  RequestReattestationSchema,
  type ReattestationResult,
  type TrainingAssignment,
  type TrainingOverview,
  type TrainingOverviewPerson,
  type TrainingPath,
  type TrainingPathOverview,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type UseCaseContext,
} from "@corely/kernel";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import { utcDate } from "../domain/training-assignment";
import { countGroups, overviewGroup, type OverviewGroup } from "../domain/training-overview";
import { pathProcedureIds } from "../domain/training-path";
import {
  isOlderVersion,
  olderVersionSteps,
  requestReattestation,
} from "../domain/training-reattestation";
import { recordAssignment } from "./assignment-audit";
import { AssignmentViews } from "./assignment-views";
import { AssignmentVisibility } from "./assignment-visibility";
import { LearningAccessService, RecordPermissionSets } from "./learning-access.service";
import { LearningCommandRunner } from "./learning-command-runner";
import { LearningDirectory } from "./learning-directory";
import { LEARNING_REPOSITORY, type LearningRepositoryPort } from "./ports/learning-repository.port";
import { TrainingFollowUps } from "./training-follow-ups";
import { overviewCsv } from "./training-overview-csv";
import { TrainingStepViews } from "./training-step-views";

interface OverviewRow {
  assignment: TrainingAssignment;
  path: TrainingPath;
  group: OverviewGroup;
}

/**
 * What is outstanding on each published path, for the staff a reader may see: every record for a
 * training owner, direct reports for a manager. Staff who have left are left out; their records
 * stay under the training records. A training owner can ask for a changed procedure step to be
 * attested again.
 */
@Injectable()
export class TrainingOverviewUseCase {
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

  async overview(ctx: UseCaseContext): Promise<TrainingOverview> {
    const { viewer, paths, rows, today } = await this.select(ctx);
    return {
      items: paths
        .map((path) => ({
          path: { id: path.id, name: path.name, stepCount: path.steps.length },
          counts: countGroups(rows.filter((row) => row.path === path).map((row) => row.group)),
        }))
        // A manager is shown only the paths their reports were assigned.
        .filter((item) => viewer.canManage || item.counts.assigned > 0)
        .sort((left, right) => left.path.name.localeCompare(right.path.name)),
      asOf: today,
      access: { canManage: viewer.canManage },
    };
  }

  async path(pathId: string, ctx: UseCaseContext): Promise<TrainingPathOverview> {
    const selection = await this.select(ctx, pathId);
    const { viewer, rows, today } = selection;
    const [path] = selection.paths;
    if (!path || (!viewer.canManage && rows.length === 0)) {
      throw new NotFoundException("Training path not found");
    }
    const published = await this.stepViews.published(pathProcedureIds(path.steps), ctx);
    const people = await this.people(selection, ctx);
    const group = (name: OverviewGroup) =>
      people.flatMap((person, index) => (rows[index]?.group === name ? [person] : []));
    return {
      path: { id: path.id, name: path.name, stepCount: path.steps.length },
      counts: countGroups(rows.map((row) => row.group)),
      overdue: group("overdue"),
      inProgress: group("inProgress"),
      completed: group("completed"),
      changedSteps: path.steps.flatMap((step) => {
        const current = step.kind === "procedure" ? published.get(step.procedureId) : undefined;
        const olderCompletions = rows.filter(({ assignment }) =>
          isOlderVersion(
            assignment.completions.find((completion) => completion.stepId === step.id),
            current?.version
          )
        ).length;
        return current && olderCompletions
          ? [
              {
                stepId: step.id,
                title: current.title,
                publishedVersion: current.version,
                olderCompletions,
              },
            ]
          : [];
      }),
      formerStaffRecords: selection.formerStaffRecords,
      asOf: today,
      access: { canManage: viewer.canManage },
    };
  }

  /** The overview rows of the permitted scope, for every published path or for one. */
  async exportCsv(query: unknown, ctx: UseCaseContext): Promise<{ fileName: string; csv: string }> {
    const { pathId } = ExportTrainingOverviewQuerySchema.parse(query);
    const selection = await this.select(ctx, pathId);
    const { auth, viewer, rows, today } = selection;
    if (pathId && (!selection.paths.length || (!viewer.canManage && rows.length === 0))) {
      throw new NotFoundException("Training path not found");
    }
    const people = await this.people(selection, ctx);
    await this.audit.log({
      tenantId: auth.scope.tenantId,
      userId: auth.userId,
      action: "learning.overview.exported",
      entityType: "TrainingOverview",
      entityId: auth.scope.workspaceId,
      metadata: {
        workspaceId: auth.scope.workspaceId,
        rows: rows.length,
        asOf: today,
        pathId: pathId ?? null,
        scope: viewer.canManage ? "workspace" : "reports",
      },
    });
    return {
      fileName: `training-overview-${today}.csv`,
      csv: overviewCsv(
        people.map((person, index) => ({
          ...person,
          group: rows[index]?.group ?? "inProgress",
          reattestationRequestedAt: rows[index]?.assignment.reattestation?.requestedAt ?? null,
        }))
      ),
    };
  }

  /**
   * Reopens the step for every current staff member whose completion was made on an older
   * version of the procedure. The earlier completions are kept as history. One request takes a
   * bounded number of records and reports the rest as remaining.
   */
  requestReattestation(
    pathId: string,
    stepId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { procedureVersion, dueDate = null } = RequestReattestationSchema.parse(body);
    return this.runner.execute<ReattestationResult>({
      ctx,
      permissions: RecordPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.reattestation", pathId, stepId, procedureVersion, dueDate],
      replay: async (_auth, reference) => {
        if (reference.kind !== "reattestation") {
          throw new NotFoundException("Training path not found");
        }
        return { requested: reference.requested, remaining: reference.remaining };
      },
      run: async (auth, tx) => {
        const path = await this.repo.getPath(auth.scope, pathId, tx);
        if (!path) {
          throw new NotFoundException("Training path not found");
        }
        if (path.status !== "published") {
          throw new LearningRuleViolation(
            "PATH_NOT_PUBLISHED",
            "Re-attestation can be requested on a published path only"
          );
        }
        const step = path.steps.find((candidate) => candidate.id === stepId);
        if (step?.kind !== "procedure") {
          throw new LearningRuleViolation(
            "STEP_NOT_FOUND",
            "This step is not a procedure of the path"
          );
        }
        const publishedVersion = await this.stepViews.publishedVersion(step.procedureId, ctx, tx);
        if (publishedVersion === null) {
          throw new LearningRuleViolation(
            "STEP_UNAVAILABLE",
            "This procedure is not published, or you cannot open it"
          );
        }
        if (publishedVersion !== procedureVersion) {
          throw new LearningRuleViolation(
            "PROCEDURE_VERSION_CHANGED",
            "The procedure was published again. Reload before asking"
          );
        }
        const staff = await this.directory.staffById(auth.scope, tx);
        const actor = { now: this.clock.now(), actorUserId: auth.userId };
        const candidates = (await this.repo.listAssignments(auth.scope, tx))
          .filter(
            (assignment) =>
              assignment.pathId === path.id && staff.get(assignment.staffId)?.archived === false
          )
          .sort((left, right) => left.id.localeCompare(right.id));
        const reopened: TrainingAssignment[] = [];
        let remaining = 0;
        for (const assignment of candidates) {
          const request = requestReattestation(
            assignment,
            path,
            { stepId, publishedVersion, dueDate },
            actor
          );
          if (!request) {
            continue;
          }
          if (reopened.length >= LEARNING_LIMITS.reattestationBatch) {
            remaining += 1;
            continue;
          }
          const next = await this.followUps.schedule(auth, request, path, ctx, tx);
          await recordAssignment(this.audit, auth, "reattestation-requested", next, tx, {
            stepId,
            procedureVersion: publishedVersion,
            earlierVersion: next.earlierCompletions.at(-1)?.procedureVersion ?? null,
          });
          reopened.push(next);
        }
        // All records in one statement: a full batch has to fit into the command's transaction.
        await this.repo.updateAssignments(auth.scope, reopened, tx);
        const requested = reopened.length;
        await this.audit.log(
          {
            tenantId: auth.scope.tenantId,
            userId: auth.userId,
            action: "learning.path.reattestation-requested",
            entityType: "TrainingPath",
            entityId: path.id,
            metadata: {
              workspaceId: auth.scope.workspaceId,
              stepId,
              procedureVersion: publishedVersion,
              dueDate,
              requested,
              remaining,
            },
          },
          tx
        );
        return {
          result: { requested, remaining },
          reference: { kind: "reattestation", requested, remaining },
        };
      },
    });
  }

  /**
   * Published paths and the records of current staff the reader may see, each with its group.
   * Rows are ordered by path name, then by the person's name.
   */
  private async select(ctx: UseCaseContext, pathId?: string) {
    const auth = await this.access.authorize(ctx, RecordPermissionSets.member);
    const viewer = await this.visibility.viewer(auth);
    if (!viewer.canManage && !RecordPermissionSets.team.every(auth.can)) {
      throw new ForbiddenException("Learning permission required");
    }
    const today = utcDate(this.clock.now());
    const staff = await this.directory.staffById(auth.scope);
    const paths = (await this.repo.listPaths(auth.scope)).filter(
      (path) => path.status === "published" && (!pathId || path.id === pathId)
    );
    const byId = new Map(paths.map((path) => [path.id, path]));
    const name = (staffId: string) => staff.get(staffId)?.displayName ?? "";
    const rows: OverviewRow[] = [];
    let formerStaffRecords = 0;
    for (const assignment of await this.repo.listAssignments(auth.scope)) {
      const path = byId.get(assignment.pathId);
      if (!path || !(viewer.canManage || viewer.reportIds.has(assignment.staffId))) {
        continue;
      }
      if (staff.get(assignment.staffId)?.archived !== false) {
        formerStaffRecords += 1;
        continue;
      }
      const group = overviewGroup(assignment, path, today);
      if (group) {
        rows.push({ assignment, path, group });
      }
    }
    rows.sort(
      (left, right) =>
        left.path.name.localeCompare(right.path.name) ||
        name(left.assignment.staffId).localeCompare(name(right.assignment.staffId)) ||
        left.assignment.id.localeCompare(right.assignment.id)
    );
    return { auth, viewer, today, staff, paths, rows, formerStaffRecords };
  }

  /** One entry per row, in the same order, with the reader's view of older versions. */
  private async people(
    selection: Awaited<ReturnType<TrainingOverviewUseCase["select"]>>,
    ctx: UseCaseContext
  ): Promise<TrainingOverviewPerson[]> {
    const { rows, staff, viewer, today } = selection;
    const published = await this.stepViews.published(
      [...new Set(rows.map((row) => row.path))].flatMap((path) => pathProcedureIds(path.steps)),
      ctx
    );
    const versions = new Map([...published].map(([id, { version }]) => [id, version]));
    return rows.map(({ assignment, path }) => ({
      assignment: this.views.item(assignment, path, staff, viewer, today),
      olderVersionSteps: olderVersionSteps(assignment, path, versions).length,
    }));
  }
}

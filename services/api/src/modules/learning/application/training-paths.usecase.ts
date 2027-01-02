import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CreateTrainingPathSchema,
  LEARNING_LIMITS,
  ListTrainingPathsQuerySchema,
  SetTrainingPathReviewerSchema,
  TrainingPathVersionCommandSchema,
  TrainingProcedureOptionsQuerySchema,
  UpdateTrainingPathSchema,
  type TrainingPath,
  type TrainingPathList,
  type TrainingPathView,
  type TrainingProcedureOptions,
  type TrainingStaffOptions,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  PUBLISHED_PROCEDURE_CATALOG,
  type PublishedProcedureCatalog,
} from "../../knowledge/public";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import { settleAfterPathChange } from "../domain/training-assignment";
import {
  archivePath,
  comparePaths,
  createPath,
  matchesPath,
  pathProcedureIds,
  publishPath,
  setPathReviewer,
  updatePath,
  type PathChangeContext,
  type PathChangedField,
} from "../domain/training-path";
import { recordAssignment } from "./assignment-audit";
import {
  LearningAccessService,
  PathPermissionSets,
  type LearningAuthorization,
} from "./learning-access.service";
import { LearningCommandRunner, staleVersion } from "./learning-command-runner";
import { LearningDirectory } from "./learning-directory";
import { TrainingStepViews } from "./training-step-views";
import {
  LEARNING_REPOSITORY,
  type LearningRepositoryPort,
  type LearningResultReference,
} from "./ports/learning-repository.port";

type Committed = { result: TrainingPathView; reference: LearningResultReference };

/** A replayed path command always refers to a path. */
function referencedPath(reference: LearningResultReference): string {
  if (reference.kind !== "path") {
    throw new NotFoundException("Training path not found");
  }
  return reference.id;
}

/**
 * Training paths: an ordered list of published Knowledge procedures and approved links. The path
 * holds references only; procedure titles and content are read from Knowledge for each reader.
 */
@Injectable()
export class TrainingPathsUseCase {
  constructor(
    @Inject(LEARNING_REPOSITORY) private readonly repo: LearningRepositoryPort,
    private readonly access: LearningAccessService,
    private readonly runner: LearningCommandRunner,
    @Inject(PUBLISHED_PROCEDURE_CATALOG) private readonly procedures: PublishedProcedureCatalog,
    private readonly stepViews: TrainingStepViews,
    private readonly directory: LearningDirectory,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Readers without the manage permission see published paths only. */
  async list(query: unknown, ctx: UseCaseContext): Promise<TrainingPathList> {
    const auth = await this.access.authorize(ctx, PathPermissionSets.read);
    const {
      page = 1,
      pageSize = 25,
      status = "current",
      q,
    } = ListTrainingPathsQuerySchema.parse(query);
    const filter = { q, status };
    const matches = (await this.repo.listPaths(auth.scope))
      .filter((path) => this.visible(path, auth) && matchesPath(path, filter))
      .sort(comparePaths);
    const names = await this.directory.userNames(matches.map((path) => path.ownerUserId));
    return {
      items: matches.slice((page - 1) * pageSize, page * pageSize).map(({ steps, ...path }) => ({
        ...path,
        ownerName: names.get(path.ownerUserId) ?? null,
        stepCount: steps.length,
      })),
      page,
      pageSize,
      total: matches.length,
      access: auth.access,
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<TrainingPathView> {
    const auth = await this.access.authorize(ctx, PathPermissionSets.read);
    return this.view(await this.require(auth, id), auth, ctx);
  }

  /** Published procedures the training owner may add; needs the owner's own Knowledge access. */
  async procedureOptions(query: unknown, ctx: UseCaseContext): Promise<TrainingProcedureOptions> {
    await this.access.authorize(ctx, PathPermissionSets.manage);
    const parsed = TrainingProcedureOptionsQuerySchema.parse(query);
    try {
      const found = await this.procedures.searchPublished(parsed, ctx);
      const items = found.items.slice(0, LEARNING_LIMITS.procedureOptionsMax);
      return {
        knowledgeAvailable: true,
        items: items.map(({ id, title, version }) => ({
          procedureId: id,
          title,
          procedureVersion: version,
        })),
        limited: found.limited || found.items.length > items.length,
      };
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return { knowledgeAvailable: false, items: [], limited: false };
      }
      throw error;
    }
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<TrainingPathView> {
    const input = CreateTrainingPathSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: PathPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.create", input],
      replay: this.replay(ctx),
      run: async (auth, tx) => {
        if ((await this.repo.countPaths(auth.scope, tx)) >= LEARNING_LIMITS.pathsPerWorkspace) {
          throw new LearningRuleViolation(
            "PATH_LIMIT_REACHED",
            `A workspace can hold at most ${LEARNING_LIMITS.pathsPerWorkspace} training paths`
          );
        }
        const change = createPath(input, this.context(auth));
        await this.assertPublished(change.addedProcedureIds, ctx, tx);
        return this.commit(
          auth,
          ctx,
          "learning.path.created",
          change.path,
          change.changedFields,
          tx
        );
      },
    });
  }

  update(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<TrainingPathView> {
    const { version, ...fields } = UpdateTrainingPathSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: PathPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.update", id, version, fields],
      replay: this.replay(ctx),
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        const change = updatePath(current, fields, this.context(auth));
        if (!change) {
          return {
            result: await this.view(current, auth, ctx, tx),
            reference: { kind: "path", id },
          };
        }
        // Steps already in the path stay even if their procedure was archived since.
        await this.assertPublished(change.addedProcedureIds, ctx, tx);
        const kept = new Set(change.path.steps.map((step) => step.id));
        if (current.steps.some((step) => !kept.has(step.id))) {
          await this.settleRecords(auth, change.path, tx);
        }
        return this.commit(
          auth,
          ctx,
          "learning.path.updated",
          change.path,
          change.changedFields,
          tx
        );
      },
    });
  }

  /** The training owner's approval: every procedure step must be published and readable now. */
  publish(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = TrainingPathVersionCommandSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: PathPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.publish", id, version],
      replay: this.replay(ctx),
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        const path = publishPath(current, this.context(auth));
        await this.assertPublished(pathProcedureIds(path.steps), ctx, tx);
        return this.commit(auth, ctx, "learning.path.published", path, [], tx);
      },
    });
  }

  /** Current staff by name, for naming a reviewer. */
  async staffOptions(ctx: UseCaseContext): Promise<TrainingStaffOptions> {
    const auth = await this.access.authorize(ctx, PathPermissionSets.manage);
    return {
      items: [...(await this.directory.staffById(auth.scope)).values()]
        .filter((staff) => !staff.archived)
        .sort((left, right) => left.displayName.localeCompare(right.displayName)),
    };
  }

  /**
   * Names who confirms completion for assignments made from now on, or removes the requirement.
   * Assignments that already exist keep the reviewer they were made with.
   */
  setReviewer(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, reviewerStaffId } = SetTrainingPathReviewerSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: PathPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.reviewer", id, version, reviewerStaffId],
      replay: this.replay(ctx),
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        const path = setPathReviewer(current, reviewerStaffId, this.context(auth));
        if (!path) {
          return {
            result: await this.view(current, auth, ctx, tx),
            reference: { kind: "path", id },
          };
        }
        const reviewer =
          reviewerStaffId && (await this.directory.staffById(auth.scope, tx)).get(reviewerStaffId);
        if (reviewerStaffId && (!reviewer || reviewer.archived)) {
          throw new LearningRuleViolation(
            "REVIEWER_NOT_AVAILABLE",
            "The reviewer must be a current staff member"
          );
        }
        return this.commit(auth, ctx, "learning.path.reviewer-set", path, ["reviewerStaffId"], tx);
      },
    });
  }

  /** Archival keeps the path and its steps; nothing is deleted. */
  archive(id: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version } = TrainingPathVersionCommandSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: PathPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["path.archive", id, version],
      replay: this.replay(ctx),
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        const path = archivePath(current, this.context(auth));
        return this.commit(auth, ctx, "learning.path.archived", path, [], tx);
      },
    });
  }

  private context(auth: LearningAuthorization): PathChangeContext {
    return { now: this.clock.now(), actorUserId: auth.userId, newId: randomUUID };
  }

  /** A draft or archived procedure, or one the owner may not open, cannot become a step. */
  private async assertPublished(ids: string[], ctx: UseCaseContext, tx: TransactionContext) {
    if (ids.length === 0) {
      return;
    }
    const readable = new Set(
      (await this.procedures.summarizePublished(ids, ctx, tx)).map((summary) => summary.id)
    );
    if (!ids.every((id) => readable.has(id))) {
      throw new LearningRuleViolation(
        "PROCEDURE_NOT_PUBLISHED",
        "Only published procedures you can open may be added to a path"
      );
    }
  }

  /** Completes the records for which a removed step was the last one outstanding. */
  private async settleRecords(
    auth: LearningAuthorization,
    path: TrainingPath,
    tx: TransactionContext
  ) {
    const completed = (await this.repo.listAssignments(auth.scope, tx))
      .filter((assignment) => assignment.pathId === path.id)
      .flatMap((assignment) => settleAfterPathChange(assignment, path, this.clock.now()) ?? []);
    await this.repo.updateAssignments(auth.scope, completed, tx);
    for (const assignment of completed) {
      await recordAssignment(this.audit, auth, "completed", assignment, tx, {
        pathVersion: path.version,
      });
    }
  }

  /** Record and audit row in the caller's transaction. */
  private async commit(
    auth: LearningAuthorization,
    ctx: UseCaseContext,
    action: string,
    path: TrainingPath,
    changedFields: PathChangedField[],
    tx: TransactionContext
  ): Promise<Committed> {
    await this.repo.savePath(auth.scope, path, tx);
    // Audit rows carry record references and changed field names only, never free-text values.
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.userId,
        action,
        entityType: "TrainingPath",
        entityId: path.id,
        metadata: {
          workspaceId: auth.scope.workspaceId,
          version: path.version,
          status: path.status,
          stepCount: path.steps.length,
          changedFields,
        },
      },
      tx
    );
    return {
      result: await this.view(path, auth, ctx, tx),
      reference: { kind: "path", id: path.id },
    };
  }

  private visible(path: TrainingPath, auth: LearningAuthorization) {
    return auth.access.canManage || path.status === "published";
  }

  private async require(auth: LearningAuthorization, id: string, tx?: TransactionContext) {
    const path = await this.repo.getPath(auth.scope, id, tx);
    if (!path || !this.visible(path, auth)) {
      // Also the answer for another workspace's or tenant's path id, and for an unapproved path.
      throw new NotFoundException("Training path not found");
    }
    return path;
  }

  private async requireVersion(
    auth: LearningAuthorization,
    id: string,
    version: number,
    tx: TransactionContext
  ) {
    const path = await this.require(auth, id, tx);
    if (path.version !== version) {
      throw staleVersion();
    }
    return path;
  }

  private replay(ctx: UseCaseContext) {
    return async (
      auth: LearningAuthorization,
      reference: LearningResultReference,
      tx: TransactionContext
    ): Promise<TrainingPathView> =>
      this.view(await this.require(auth, referencedPath(reference), tx), auth, ctx, tx);
  }

  private async view(
    path: TrainingPath,
    auth: LearningAuthorization,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<TrainingPathView> {
    const { steps, ...fields } = path;
    return {
      ...fields,
      ownerName:
        (await this.directory.userNames([path.ownerUserId], tx)).get(path.ownerUserId) ?? null,
      reviewer: path.reviewerStaffId
        ? ((await this.directory.staffById(auth.scope, tx)).get(path.reviewerStaffId) ?? null)
        : null,
      steps: await this.stepViews.resolve(steps, ctx, tx),
      access: auth.access,
    };
  }
}

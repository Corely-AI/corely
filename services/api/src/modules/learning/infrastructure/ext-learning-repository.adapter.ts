import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import { createHash } from "node:crypto";
import {
  TrainingAssignmentSchema,
  TrainingPathSchema,
  type TrainingAssignment,
  type TrainingPath,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  LearningReplay,
  LearningRepositoryPort,
  LearningScope,
} from "../application/ports/learning-repository.port";

export const LEARNING_MODULE_ID = "learning";
type LearningKind = "paths" | "assignments" | "assignment-claims" | "replays";

const replaySchema = z
  .object({
    fingerprint: z.string(),
    reference: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("path"), id: z.string() }).strict(),
      z.object({ kind: z.literal("assignment"), id: z.string() }).strict(),
      z
        .object({
          kind: z.literal("assignments"),
          ids: z.array(z.string()),
          created: z.number().int().nonnegative(),
        })
        .strict(),
      z
        .object({
          kind: z.literal("reattestation"),
          requested: z.number().int().nonnegative(),
          remaining: z.number().int().nonnegative(),
        })
        .strict(),
    ]),
  })
  .strict();

const claimSchema = z.object({ assignmentId: z.string() }).strict();
/** Staff ids are free-form in People, so the pair is hashed into a fixed-size key. */
const claimKey = (pathId: string, staffId: string) =>
  createHash("sha256")
    .update(JSON.stringify([pathId, staffId]))
    .digest("hex");

const scopeOf = (scope: LearningScope, kind: LearningKind) =>
  `workspace:${scope.workspaceId}:${kind}`;
const keyFor = (scope: LearningScope, kind: LearningKind, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: LEARNING_MODULE_ID,
  scope: scopeOf(scope, kind),
  key,
});

/** ext.kv persistence (moduleId `learning`); no Learning tables or migrations. */
@Injectable()
export class ExtLearningRepositoryAdapter implements LearningRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(scope: LearningScope, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        // Serialize every Learning writer of this workspace (versions, limits, replays).
        await getPrismaClient(this.prisma, tx)
          .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["learning", scope.tenantId, scope.workspaceId])}, 0))::text`;
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  private where(scope: LearningScope, kind: LearningKind) {
    return { tenantId: scope.tenantId, moduleId: LEARNING_MODULE_ID, scope: scopeOf(scope, kind) };
  }

  async listPaths(scope: LearningScope, tx?: TransactionContext): Promise<TrainingPath[]> {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: this.where(scope, "paths"),
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => TrainingPathSchema.parse(row.value));
  }

  countPaths(scope: LearningScope, tx?: TransactionContext): Promise<number> {
    return getPrismaClient(this.prisma, tx).extKv.count({ where: this.where(scope, "paths") });
  }

  async getPath(scope: LearningScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "paths", id), tx);
    return row ? TrainingPathSchema.parse(row.value) : null;
  }

  async savePath(scope: LearningScope, path: TrainingPath, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "paths", path.id), value: TrainingPathSchema.parse(path) },
      tx
    );
  }

  async listAssignments(scope: LearningScope, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: this.where(scope, "assignments"),
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => TrainingAssignmentSchema.parse(row.value));
  }

  countAssignments(scope: LearningScope, tx?: TransactionContext): Promise<number> {
    return getPrismaClient(this.prisma, tx).extKv.count({
      where: this.where(scope, "assignments"),
    });
  }

  async getAssignment(scope: LearningScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "assignments", id), tx);
    return row ? TrainingAssignmentSchema.parse(row.value) : null;
  }

  async findAssignment(
    scope: LearningScope,
    pathId: string,
    staffId: string,
    tx?: TransactionContext
  ) {
    const claim = await this.kv.get(
      keyFor(scope, "assignment-claims", claimKey(pathId, staffId)),
      tx
    );
    return claim
      ? this.getAssignment(scope, claimSchema.parse(claim.value).assignmentId, tx)
      : null;
  }

  async createAssignment(
    scope: LearningScope,
    assignment: TrainingAssignment,
    tx: TransactionContext
  ) {
    // Insert only: a second claim for the same path and person fails on the unique key.
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...keyFor(scope, "assignment-claims", claimKey(assignment.pathId, assignment.staffId)),
        value: { assignmentId: assignment.id },
      },
    });
    await this.saveAssignment(scope, assignment, tx);
  }

  async saveAssignment(
    scope: LearningScope,
    assignment: TrainingAssignment,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        ...keyFor(scope, "assignments", assignment.id),
        value: TrainingAssignmentSchema.parse(assignment),
      },
      tx
    );
  }

  /** One statement, so changing many records does not hold the workspace lock for long. */
  async updateAssignments(
    scope: LearningScope,
    assignments: readonly TrainingAssignment[],
    tx: TransactionContext
  ) {
    if (assignments.length === 0) {
      return;
    }
    const { tenantId, moduleId, scope: kvScope } = this.where(scope, "assignments");
    const values = JSON.stringify(
      Object.fromEntries(
        assignments.map((assignment) => [assignment.id, TrainingAssignmentSchema.parse(assignment)])
      )
    );
    const updated = await getPrismaClient(this.prisma, tx).$executeRaw`
      UPDATE "ext"."ExtKv" AS stored
      SET "value" = changed.value, "updatedAt" = statement_timestamp()
      FROM jsonb_each(${values}::jsonb) AS changed(key, value)
      WHERE stored."tenantId" = ${tenantId} AND stored."moduleId" = ${moduleId}
        AND stored."scope" = ${kvScope} AND stored."key" = changed.key`;
    if (updated !== assignments.length) {
      throw new Error("A training record to update does not exist");
    }
  }

  async getReplay(scope: LearningScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "replays", key), tx);
    return row ? (replaySchema.parse(row.value) as LearningReplay) : null;
  }

  async saveReplay(
    scope: LearningScope,
    key: string,
    replay: LearningReplay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, "replays", key), value: replay }, tx);
  }
}

import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  CustodyAssignmentSchema,
  EquipmentHistoryEntrySchema,
  EquipmentSchema,
  type CustodyAssignment,
  type Equipment,
  type EquipmentHistoryEntry,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  AssetsIdentifierKind,
  AssetsReplay,
  AssetsRepositoryPort,
  AssetsScope,
} from "../application/ports/assets-repository.port";

export const ASSETS_MODULE_ID = "assets";
type AssetsKind = "equipment" | "identifiers" | "history" | "assignments" | "custody" | "replays";

const replaySchema = z
  .object({
    fingerprint: z.string(),
    reference: z.object({ kind: z.literal("equipment"), id: z.string() }).strict(),
  })
  .strict();
const identifierSchema = z.object({ equipmentId: z.string() }).strict();

const scopeOf = (scope: AssetsScope, kind: AssetsKind) => `workspace:${scope.workspaceId}:${kind}`;
const keyFor = (scope: AssetsScope, kind: AssetsKind, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: ASSETS_MODULE_ID,
  scope: scopeOf(scope, kind),
  key,
});
const identifierKey = (kind: AssetsIdentifierKind, normalized: string) => `${kind}:${normalized}`;
export const historyKey = (equipmentId: string, version: number) =>
  `${equipmentId}:${String(version).padStart(8, "0")}`;
const assignmentKey = (equipmentId: string, id: string) => `${equipmentId}:${id}`;

/** ext.kv persistence (moduleId `assets`); no Assets tables or migrations. */
@Injectable()
export class ExtAssetsRepositoryAdapter implements AssetsRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(scope: AssetsScope, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        // Serialize every Assets writer of this workspace (identifiers, versions, replays).
        await getPrismaClient(this.prisma, tx)
          .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["assets", scope.tenantId, scope.workspaceId])}, 0))::text`;
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  private where(scope: AssetsScope, kind: AssetsKind, keyPrefix?: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: ASSETS_MODULE_ID,
      scope: scopeOf(scope, kind),
      ...(keyPrefix ? { key: { startsWith: keyPrefix } } : {}),
    };
  }

  async listEquipment(scope: AssetsScope, tx?: TransactionContext): Promise<Equipment[]> {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: this.where(scope, "equipment"),
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => EquipmentSchema.parse(row.value));
  }

  countEquipment(scope: AssetsScope, tx?: TransactionContext): Promise<number> {
    return getPrismaClient(this.prisma, tx).extKv.count({ where: this.where(scope, "equipment") });
  }

  async getEquipment(scope: AssetsScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "equipment", id), tx);
    return row ? EquipmentSchema.parse(row.value) : null;
  }

  async saveEquipment(scope: AssetsScope, equipment: Equipment, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "equipment", equipment.id), value: EquipmentSchema.parse(equipment) },
      tx
    );
  }

  async findIdentifierOwner(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx?: TransactionContext
  ) {
    const row = await this.kv.get(
      keyFor(scope, "identifiers", identifierKey(kind, normalized)),
      tx
    );
    return row ? identifierSchema.parse(row.value).equipmentId : null;
  }

  async claimIdentifier(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    equipmentId: string,
    tx: TransactionContext
  ) {
    // `create` (not upsert): the unique ext.kv key rejects a second holder of the identifier.
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...keyFor(scope, "identifiers", identifierKey(kind, normalized)),
        value: { equipmentId },
      },
    });
  }

  async releaseIdentifier(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: { ...this.where(scope, "identifiers"), key: identifierKey(kind, normalized) },
    });
  }

  async appendHistory(scope: AssetsScope, entry: EquipmentHistoryEntry, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...keyFor(scope, "history", historyKey(entry.equipmentId, entry.version)),
        value: EquipmentHistoryEntrySchema.parse(entry),
      },
    });
  }

  async listHistory(scope: AssetsScope, equipmentId: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: this.where(scope, "history", `${equipmentId}:`),
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => EquipmentHistoryEntrySchema.parse(row.value));
  }

  async listAssignments(scope: AssetsScope, equipmentId?: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: this.where(scope, "assignments", equipmentId ? `${equipmentId}:` : undefined),
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => CustodyAssignmentSchema.parse(row.value));
  }

  async getAssignment(
    scope: AssetsScope,
    equipmentId: string,
    id: string,
    tx?: TransactionContext
  ) {
    const row = await this.kv.get(keyFor(scope, "assignments", assignmentKey(equipmentId, id)), tx);
    return row ? CustodyAssignmentSchema.parse(row.value) : null;
  }

  async saveAssignment(scope: AssetsScope, assignment: CustodyAssignment, tx: TransactionContext) {
    await this.kv.set(
      {
        ...keyFor(scope, "assignments", assignmentKey(assignment.equipmentId, assignment.id)),
        value: CustodyAssignmentSchema.parse(assignment),
      },
      tx
    );
  }

  async isHeld(scope: AssetsScope, equipmentId: string, tx?: TransactionContext) {
    return Boolean(await this.kv.get(keyFor(scope, "custody", equipmentId), tx));
  }

  async claimCustody(
    scope: AssetsScope,
    equipmentId: string,
    assignmentId: string,
    tx: TransactionContext
  ) {
    // `create` (not upsert): the unique ext.kv key rejects a second holder of the item.
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: { ...keyFor(scope, "custody", equipmentId), value: { assignmentId } },
    });
  }

  async releaseCustody(scope: AssetsScope, equipmentId: string, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: { ...this.where(scope, "custody"), key: equipmentId },
    });
  }

  async getReplay(scope: AssetsScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "replays", key), tx);
    return row ? (replaySchema.parse(row.value) as AssetsReplay) : null;
  }

  async saveReplay(scope: AssetsScope, key: string, replay: AssetsReplay, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "replays", key), value: replay }, tx);
  }
}

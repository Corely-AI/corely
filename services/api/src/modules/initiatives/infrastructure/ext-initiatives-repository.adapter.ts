import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  INITIATIVES_APP_ID,
  InitiativeHistoryEntrySchema,
  InitiativeSchema,
  MilestoneTaskLinkSchema,
  type Initiative,
  type InitiativeHistoryEntry,
  type MilestoneTaskLink,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  InitiativesReplay,
  InitiativesRepositoryPort,
  InitiativesScope,
} from "../application/ports/initiatives-repository.port";

type RecordKind = "initiatives" | "history" | "links" | "replays";

const replaySchema = z.object({ fingerprint: z.string(), initiativeId: z.string() }).strict();
const namespace = (scope: InitiativesScope, kind: RecordKind) => ({
  tenantId: scope.tenantId,
  moduleId: INITIATIVES_APP_ID,
  scope: `workspace:${scope.workspaceId}:${kind}`,
});
const historyKey = (initiativeId: string, version: number) =>
  `${initiativeId}:${String(version).padStart(8, "0")}`;

const linkKey = (link: MilestoneTaskLink) => `${link.initiativeId}:${link.taskId}`;

/** ext.kv persistence (moduleId `initiatives`); no tables or migrations. */
@Injectable()
export class ExtInitiativesRepositoryAdapter implements InitiativesRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(
    scope: InitiativesScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T> {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        const lock = JSON.stringify([INITIATIVES_APP_ID, scope.tenantId, scope.workspaceId]);
        await getPrismaClient(this.prisma, tx)
          .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  async list(scope: InitiativesScope, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: namespace(scope, "initiatives"),
      select: { value: true },
    });
    return rows.map((row) => InitiativeSchema.parse(row.value));
  }

  count(scope: InitiativesScope, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).extKv.count({ where: namespace(scope, "initiatives") });
  }

  async get(scope: InitiativesScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...namespace(scope, "initiatives"), key: id }, tx);
    return row ? InitiativeSchema.parse(row.value) : null;
  }

  async save(scope: InitiativesScope, initiative: Initiative, tx: TransactionContext) {
    await this.kv.set(
      {
        ...namespace(scope, "initiatives"),
        key: initiative.id,
        value: InitiativeSchema.parse(initiative),
      },
      tx
    );
  }

  async appendHistory(
    scope: InitiativesScope,
    entry: InitiativeHistoryEntry,
    tx: TransactionContext
  ) {
    // `create` (not upsert): the unique ext.kv key rejects a second entry for a version.
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...namespace(scope, "history"),
        key: historyKey(entry.initiativeId, entry.version),
        value: InitiativeHistoryEntrySchema.parse(entry),
      },
    });
  }

  async listHistory(scope: InitiativesScope, initiativeId: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { ...namespace(scope, "history"), key: { startsWith: `${initiativeId}:` } },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => InitiativeHistoryEntrySchema.parse(row.value));
  }

  async listTaskLinks(scope: InitiativesScope, initiativeId: string, tx?: TransactionContext) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: { ...namespace(scope, "links"), key: { startsWith: `${initiativeId}:` } },
      select: { value: true },
    });
    return rows
      .map((row) => MilestoneTaskLinkSchema.parse(row.value))
      .sort((a, b) => a.linkedAt.localeCompare(b.linkedAt) || a.taskId.localeCompare(b.taskId));
  }

  async addTaskLink(scope: InitiativesScope, link: MilestoneTaskLink, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...namespace(scope, "links"),
        key: linkKey(link),
        value: MilestoneTaskLinkSchema.parse(link),
      },
    });
  }

  async removeTaskLinks(
    scope: InitiativesScope,
    links: MilestoneTaskLink[],
    tx: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).extKv.deleteMany({
      where: { ...namespace(scope, "links"), key: { in: links.map(linkKey) } },
    });
  }

  async getReplay(scope: InitiativesScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get({ ...namespace(scope, "replays"), key }, tx);
    return row ? (replaySchema.parse(row.value) as InitiativesReplay) : null;
  }

  async saveReplay(
    scope: InitiativesScope,
    key: string,
    replay: InitiativesReplay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...namespace(scope, "replays"), key, value: replay }, tx);
  }
}

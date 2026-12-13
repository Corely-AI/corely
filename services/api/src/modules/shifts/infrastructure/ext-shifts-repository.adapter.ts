import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  RosterPeriodSchema,
  RosterPublicationSchema,
  ShiftTemplateSchema,
  type RosterPeriod,
  type RosterPublication,
  type ShiftTemplate,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  ShiftsReplay,
  ShiftsRepositoryPort,
  ShiftsScope,
} from "../application/ports/shifts-repository.port";

export const SHIFTS_MODULE_ID = "shifts";
type ShiftsKind = "periods" | "publications" | "templates" | "replays" | "settings";

const replaySchema = z
  .object({
    fingerprint: z.string(),
    reference: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("period"), id: z.string() }).strict(),
      z.object({ kind: z.literal("template"), id: z.string() }).strict(),
      z.object({ kind: z.literal("settings"), id: z.string() }).strict(),
      z.object({ kind: z.literal("preferences"), id: z.string() }).strict(),
    ]),
  })
  .strict();

const scopeOf = (scope: ShiftsScope, kind: ShiftsKind) => `workspace:${scope.workspaceId}:${kind}`;
const keyFor = (scope: ShiftsScope, kind: ShiftsKind, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: SHIFTS_MODULE_ID,
  scope: scopeOf(scope, kind),
  key,
});
export const publicationKey = (periodId: string, version: number) =>
  `${periodId}:${String(version).padStart(6, "0")}`;

/** ext.kv persistence (moduleId `shifts`); no Shifts tables or migrations. */
@Injectable()
export class ExtShiftsRepositoryAdapter implements ShiftsRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(scope: ShiftsScope, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(
      async (client) => {
        const tx = client as unknown as TransactionContext;
        // Serialize every Shifts writer of this workspace (versions, replays, publications).
        await this.lock(scope, tx);
        return work(tx);
      },
      { timeout: 15000 }
    );
  }

  async lock(scope: ShiftsScope, tx: TransactionContext): Promise<void> {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["shifts", scope.tenantId, scope.workspaceId])}, 0))::text`;
  }

  private async values(
    scope: ShiftsScope,
    kind: ShiftsKind,
    tx?: TransactionContext,
    keyPrefix?: string
  ) {
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: {
        tenantId: scope.tenantId,
        moduleId: SHIFTS_MODULE_ID,
        scope: scopeOf(scope, kind),
        ...(keyPrefix ? { key: { startsWith: keyPrefix } } : {}),
      },
      select: { value: true },
      orderBy: { key: "asc" },
    });
    return rows.map((row) => row.value);
  }

  async listPeriods(scope: ShiftsScope, tx?: TransactionContext): Promise<RosterPeriod[]> {
    return (await this.values(scope, "periods", tx)).map((value) =>
      RosterPeriodSchema.parse(value)
    );
  }

  async getPeriod(scope: ShiftsScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "periods", id), tx);
    return row ? RosterPeriodSchema.parse(row.value) : null;
  }

  async savePeriod(scope: ShiftsScope, period: RosterPeriod, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "periods", period.id), value: RosterPeriodSchema.parse(period) },
      tx
    );
  }

  async listPublications(
    scope: ShiftsScope,
    periodId: string,
    tx?: TransactionContext
  ): Promise<RosterPublication[]> {
    return (await this.values(scope, "publications", tx, `${periodId}:`))
      .map((value) => RosterPublicationSchema.parse(value))
      .sort((first, second) => first.version - second.version);
  }

  async getPublication(
    scope: ShiftsScope,
    periodId: string,
    version: number,
    tx?: TransactionContext
  ) {
    const row = await this.kv.get(
      keyFor(scope, "publications", publicationKey(periodId, version)),
      tx
    );
    return row ? RosterPublicationSchema.parse(row.value) : null;
  }

  async insertPublication(
    scope: ShiftsScope,
    publication: RosterPublication,
    tx: TransactionContext
  ) {
    // `create` (not upsert): the unique ext.kv key makes publication history insert-only.
    await getPrismaClient(this.prisma, tx).extKv.create({
      data: {
        ...keyFor(scope, "publications", publicationKey(publication.periodId, publication.version)),
        value: RosterPublicationSchema.parse(publication),
      },
    });
  }

  async listTemplates(scope: ShiftsScope, tx?: TransactionContext): Promise<ShiftTemplate[]> {
    return (await this.values(scope, "templates", tx)).map((value) =>
      ShiftTemplateSchema.parse(value)
    );
  }

  async getTemplate(scope: ShiftsScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "templates", id), tx);
    return row ? ShiftTemplateSchema.parse(row.value) : null;
  }

  async saveTemplate(scope: ShiftsScope, template: ShiftTemplate, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "templates", template.id), value: ShiftTemplateSchema.parse(template) },
      tx
    );
  }

  async getReplay(scope: ShiftsScope, key: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "replays", key), tx);
    return row ? (replaySchema.parse(row.value) as ShiftsReplay) : null;
  }

  async saveReplay(scope: ShiftsScope, key: string, replay: ShiftsReplay, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope, "replays", key), value: replay }, tx);
  }
}

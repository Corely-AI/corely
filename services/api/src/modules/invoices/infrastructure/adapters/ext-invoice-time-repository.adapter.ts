import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter, PrismaService, getPrismaClient } from "@corely/data";
import {
  InvoiceTimeEntrySchema,
  InvoiceTimeProjectSchema,
  InvoiceTimeTimerSchema,
  type InvoiceTimeEntry,
  type InvoiceTimeProject,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type {
  InvoiceTimeReplay,
  InvoiceTimeRepositoryPort,
  InvoiceTimeScope,
  InvoiceTimeSession,
} from "../../application/ports/invoice-time-repository.port";

const sessionSchema = z.object({
  timer: InvoiceTimeTimerSchema.nullable(),
  lastProjectId: z.string().nullable(),
});

const replaySchema = z.object({
  fingerprint: z.string(),
  result: z.object({ projectId: z.string().optional(), invoiceId: z.string().optional() }),
});

const scopeFor = (owner: InvoiceTimeScope, bucket: string) => ({
  tenantId: owner.tenantId,
  moduleId: "invoices",
  scope: JSON.stringify(["time-billing", owner.workspaceId, owner.userId, bucket]),
});

@Injectable()
export class ExtInvoiceTimeRepositoryAdapter implements InvoiceTimeRepositoryPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kv: PrismaExtKvAdapter
  ) {}

  transaction<T>(scope: InvoiceTimeScope, work: (tx: TransactionContext) => Promise<T>) {
    const lock = JSON.stringify(["invoice-time", scope.tenantId, scope.workspaceId, scope.userId]);
    return this.prisma.$transaction(
      async (client) => {
        await client.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        return work(client as unknown as TransactionContext);
      },
      { timeout: 15000 }
    );
  }

  async projects(scope: InvoiceTimeScope, tx?: TransactionContext) {
    const records = await this.list(scope, "projects", tx);
    return records.map(({ value }) => InvoiceTimeProjectSchema.parse(value) as InvoiceTimeProject);
  }

  async saveProject(scope: InvoiceTimeScope, project: InvoiceTimeProject, tx: TransactionContext) {
    await this.kv.set({ ...scopeFor(scope, "projects"), key: project.id, value: project }, tx);
  }

  async entries(scope: InvoiceTimeScope, month: string, tx?: TransactionContext) {
    const records = await this.list(scope, `entries:${month}`, tx);
    return records.map(({ value }) => InvoiceTimeEntrySchema.parse(value) as InvoiceTimeEntry);
  }

  async saveEntry(scope: InvoiceTimeScope, entry: InvoiceTimeEntry, tx: TransactionContext) {
    const bucket = `entries:${entry.workDate.slice(0, 7)}`;
    await this.kv.set({ ...scopeFor(scope, bucket), key: entry.id, value: entry }, tx);
  }

  async session(scope: InvoiceTimeScope, tx?: TransactionContext) {
    const record = await this.kv.get({ ...scopeFor(scope, "session"), key: "timer" }, tx);
    return record
      ? (sessionSchema.parse(record.value) as InvoiceTimeSession)
      : { timer: null, lastProjectId: null };
  }

  async saveSession(scope: InvoiceTimeScope, session: InvoiceTimeSession, tx: TransactionContext) {
    await this.kv.set({ ...scopeFor(scope, "session"), key: "timer", value: session }, tx);
  }

  async replay(scope: InvoiceTimeScope, key: string, tx: TransactionContext) {
    const record = await this.kv.get({ ...scopeFor(scope, "commands"), key }, tx);
    return record ? (replaySchema.parse(record.value) as InvoiceTimeReplay) : null;
  }

  async saveReplay(
    scope: InvoiceTimeScope,
    key: string,
    replay: InvoiceTimeReplay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...scopeFor(scope, "commands"), key, value: replay }, tx);
  }

  private list(scope: InvoiceTimeScope, bucket: string, tx?: TransactionContext) {
    return getPrismaClient(this.prisma, tx).extKv.findMany({
      where: scopeFor(scope, bucket),
      select: { value: true },
    });
  }
}

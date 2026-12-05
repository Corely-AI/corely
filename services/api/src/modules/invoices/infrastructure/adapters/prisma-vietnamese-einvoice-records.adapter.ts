import { Inject, Injectable } from "@nestjs/common";
import {
  VietnameseEInvoiceSettingsInputSchema,
  VietnameseEInvoiceStatusSchema,
  type VietnameseEInvoiceSettingsInput,
} from "@corely/contracts";
import { EXT_KV_PORT, getPrismaClient, PrismaService, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import {
  VietnameseEInvoiceRecordsPort,
  type VietnameseEInvoiceOwner,
  type VietnameseEInvoiceRecord,
  type VietnameseEInvoiceScope,
} from "../../application/ports/vietnamese-einvoice-records.port";

const moduleId = "invoices-vietnamese-einvoice";

@Injectable()
export class PrismaVietnameseEInvoiceRecordsAdapter extends VietnameseEInvoiceRecordsPort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EXT_KV_PORT) private readonly store: ExtKvPort
  ) {
    super();
  }

  async lock(scope: VietnameseEInvoiceScope, tx: TransactionContext) {
    const key = `${moduleId}:${scope.tenantId}:${scope.workspaceId}`;
    await getPrismaClient(this.prisma, tx)
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }

  async getSettings(scope: VietnameseEInvoiceScope, tx?: TransactionContext) {
    const item = await this.store.get(this.key(scope, "settings"), tx);
    return item ? VietnameseEInvoiceSettingsInputSchema.parse(item.value) : null;
  }

  async saveSettings(
    scope: VietnameseEInvoiceScope,
    settings: VietnameseEInvoiceSettingsInput,
    tx: TransactionContext
  ) {
    await this.store.set({ ...this.key(scope, "settings"), value: settings }, tx);
  }

  async get(owner: VietnameseEInvoiceOwner, tx?: TransactionContext) {
    const item = await this.store.get(this.key(owner, `invoice:${owner.invoiceId}`), tx);
    if (!item) {
      return null;
    }
    const record = item.value as VietnameseEInvoiceRecord;
    return { ...record, status: VietnameseEInvoiceStatusSchema.parse(record.status) };
  }

  async save(
    owner: VietnameseEInvoiceOwner,
    record: VietnameseEInvoiceRecord,
    tx: TransactionContext
  ) {
    await this.store.set({ ...this.key(owner, `invoice:${owner.invoiceId}`), value: record }, tx);
  }

  private key(scope: VietnameseEInvoiceScope, key: string) {
    return { tenantId: scope.tenantId, scope: scope.workspaceId, moduleId, key };
  }
}

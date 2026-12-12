import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  ExpenseClaimExportCreatedEventType,
  ExpenseClaimExportEmptyCode,
  ExpenseClaimExportsQuerySchema,
  type ExpenseClaimExport,
  type ExpenseClaimExports,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup } from "../../../people/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { buildClaimExport } from "../../domain/claims/claim-export";
import { claimExportFileName, renderClaimExportCsv } from "../../domain/claims/claim-export-csv";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimAccessService } from "./claim-access.service";
import { commandIdentity } from "./claim-commands.service";
import { ExpenseClaimRepository } from "./claim-repository.port";

const PAGE_SIZE = 25;
const BATCH_SIZE = 200;
const { bookkeeping: BOOKKEEPING } = EXPENSE_CLAIM_PERMISSIONS;

/** A batch id derived from the command, so a retry finds the batch the first attempt created. */
const batchIdOf = (hash: string) =>
  [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `4${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join("-");

/** Immutable export batches for a bookkeeper or accountant. Needs no Corely ledger. */
@Injectable()
export class ClaimExportsUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<ExpenseClaimExports> {
    const { page } = ExpenseClaimExportsQuerySchema.parse(query);
    const { scope } = await this.access.require(ctx, BOOKKEEPING);
    const [{ total: pendingClaims }, { items, total }] = await Promise.all([
      this.repo.pendingExport(scope, 1),
      this.repo.listExports(scope, page, PAGE_SIZE),
    ]);
    return { pendingClaims, batchSize: BATCH_SIZE, items, total, page, pageSize: PAGE_SIZE };
  }

  /** Export everything not exported yet. Each line is exported exactly once. */
  async create(key: string | undefined, ctx: UseCaseContext): Promise<ExpenseClaimExport> {
    const { scope, userId } = await this.access.require(ctx, BOOKKEEPING);
    const id = batchIdOf(commandIdentity(userId, key, "export").key);
    return this.repo.transaction(scope, async (tx) => {
      const auth = await this.access.require(ctx, BOOKKEEPING, tx);
      const existing = await this.repo.getExport(scope, id, tx);
      if (existing) {
        return existing;
      }
      const { items: pending } = await this.repo.pendingExport(scope, BATCH_SIZE, tx);
      if (!pending.length) {
        throw new ConflictException({
          code: ExpenseClaimExportEmptyCode,
          message: "There is nothing new to export",
        });
      }
      const { total } = await this.repo.listExports(scope, 1, 1, tx);
      const profile = await this.staff.forAccount(scope, auth.userId, tx);
      const { batch, claims } = buildClaimExport(pending, {
        id,
        number: total + 1,
        createdAt: this.clock.now().toISOString(),
        createdByName: profile?.displayName ?? null,
      });
      await this.repo.addExport(scope, batch, tx);
      for (const claim of claims) {
        await this.repo.save(scope, claim, tx);
      }
      const { tenantId, workspaceId } = scope;
      const { number, lineCount, claimCount } = batch;
      const metadata = { workspaceId, batchId: id, number, lineCount, claimCount };
      await this.audit.log(
        {
          tenantId,
          userId: auth.userId,
          action: "expenses.claim-export.created",
          entityType: "ExpenseClaimExport",
          entityId: id,
          metadata,
        },
        tx
      );
      await this.outbox.enqueue(
        {
          tenantId,
          eventType: ExpenseClaimExportCreatedEventType,
          payload: metadata,
          correlationId: ctx.correlationId,
        },
        tx
      );
      return batch;
    });
  }

  async detail(id: string, ctx: UseCaseContext): Promise<ExpenseClaimExport> {
    const { scope } = await this.access.require(ctx, BOOKKEEPING);
    const batch = await this.repo.getExport(scope, id);
    if (!batch) {
      throw new NotFoundException("Export not found");
    }
    return batch;
  }

  /** Every download is audited because the file leaves Corely with personal data. */
  async file(id: string, ctx: UseCaseContext) {
    const { scope, userId } = await this.access.require(ctx, BOOKKEEPING);
    const batch = await this.detail(id, ctx);
    await this.audit.log({
      tenantId: scope.tenantId,
      userId,
      action: "expenses.claim-export.downloaded",
      entityType: "ExpenseClaimExport",
      entityId: id,
      metadata: { workspaceId: scope.workspaceId, number: batch.number },
    });
    return { fileName: claimExportFileName(batch), csv: renderClaimExportCsv(batch) };
  }
}

import { randomUUID } from "node:crypto";
import type {
  ConfirmFinanceStatement,
  FinanceStatementFile,
  FinanceStatementPreview,
  FinanceStatementRow,
  FinanceStatementSettings,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UNIT_OF_WORK,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import type { PaymentBatchActor } from "../../../shared/payment-batches/payment-source";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import {
  IDEMPOTENCY_STORAGE_PORT_TOKEN,
  type IdempotencyStoragePort,
} from "../../../shared/ports/idempotency-storage.port";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { ClaimPaymentSource } from "../../expenses/claim-payment-source.public";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { SupplierTopUps } from "../../purchasing/payment-reconciliation.public";
import { VendorBillPaymentSource } from "../../purchasing/vendor-bill-payment-source.public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PaymentBatchService } from "../application/payment-batch.service";
import { normalizeStatementId, parseFinanceStatement } from "../domain/finance-statement-file";
import {
  matchFinanceStatement,
  statementAmountAtScale,
  type StatementTarget,
} from "../domain/finance-statement-match";
import { paymentSourceKey } from "../domain/payment-batch";
import { FinanceStatementSettingsStore } from "../infrastructure/finance-statement-settings.store";
import { PaymentReconciliationService } from "./payment-reconciliation.service";

const receiptSchema = z.object({
  sourceId: z.string(),
  sourceKind: z.enum(["BILL", "CLAIM"]),
  fingerprint: z.string(),
});
const fileErrors = {
  FILE_TOO_LARGE: "Choose a file of at most 256 KiB",
  INVALID_FILE: "Choose a UTF-8 delimited file with a header and at least one entry",
  TOO_MANY_ROWS: "Choose a file with at most 250 entries",
  INVALID_HEADER: "Check for missing mapped columns or repeated column names",
};
type StatementActor = PaymentBatchActor & { tenantAdminRoleId?: string };

@Injectable()
export class FinanceStatementImportService {
  constructor(
    private readonly settings: FinanceStatementSettingsStore,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    private readonly payments: PaymentReconciliationService,
    private readonly batches: PaymentBatchService,
    private readonly bills: VendorBillPaymentSource,
    private readonly claims: ClaimPaymentSource,
    private readonly topUps: SupplierTopUps,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN) private readonly keys: IdempotencyStoragePort
  ) {}

  async configuration(actor: StatementActor) {
    const workspace = await this.workspaces.execute(actor);
    return { settings: await this.settings.get(actor), canManage: workspace.canManage === true };
  }

  async configure(actor: StatementActor, settings: FinanceStatementSettings) {
    return this.uow.withinTransaction(async (tx) => {
      await this.workspaces.execute({ ...actor, manage: true }, tx);
      await this.keys.lock?.(
        "finance.statement-import.configuration",
        actor.tenantId,
        actor.workspaceId,
        tx
      );
      await this.settings.save(actor, settings, tx);
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "finance.statement-import.configured",
          entityType: "Workspace",
          entityId: actor.workspaceId,
          metadata: {
            bankEnabled: Boolean(settings.bank),
            supplierEnabled: Boolean(settings.supplier),
          },
        },
        tx
      );
      return { settings, canManage: true };
    });
  }

  async preview(
    actor: StatementActor,
    input: FinanceStatementFile
  ): Promise<FinanceStatementPreview> {
    const prepared = await this.prepare(actor, input);
    const action = this.action(actor, input);
    const today = this.today();
    const rows = await Promise.all(
      prepared.rows.map(async (result) => {
        if ("issue" in result) {
          return { line: result.line, status: result.issue, candidates: [] };
        }
        const { line, row } = result;
        if (row.date > today) {
          return { line, row, status: "FUTURE_DATE" as const, candidates: [] };
        }
        const existing = await this.keys.get(action, actor.tenantId, this.rowKey(row));
        const match = existing
          ? {
              status:
                receiptSchema.parse(existing.body).fingerprint === stableDigest(row)
                  ? ("RECORDED" as const)
                  : ("DUPLICATE_ID" as const),
              candidates: [],
            }
          : matchFinanceStatement(row, input.source, prepared.targets);
        return { line, row, ...match };
      })
    );
    return {
      fileName: input.fileName,
      fileDigest: prepared.fileDigest,
      batchVersion: prepared.batchVersion,
      rows,
    };
  }

  async confirm(actor: StatementActor, input: ConfirmFinanceStatement) {
    const prepared = await this.prepare(actor, input);
    if (prepared.fileDigest !== input.fileDigest || prepared.batchVersion !== input.batchVersion) {
      throw new ConflictError("The file, mapping or batch changed. Preview the import again.");
    }
    const entry = prepared.rows.find(({ line }) => line === input.line);
    if (!entry || !("row" in entry)) {
      throw new ValidationError("Select a valid imported entry");
    }
    const { row } = entry;
    if (row.date > this.today()) {
      throw new ValidationError("Imported evidence must be dated today or earlier");
    }
    const action = this.action(actor, input);
    const key = this.rowKey(row);
    const fingerprint = stableDigest(row);
    const { source, revision } = input.candidate;
    return this.uow.withinTransaction(async (tx) => {
      await this.workspaces.execute(actor, tx);
      await this.keys.lock?.(
        "finance.statement-import.configuration",
        actor.tenantId,
        actor.workspaceId,
        tx
      );
      const currentSettings = await this.settings.get(actor, tx);
      const currentMapping =
        input.source === "BANK" ? currentSettings.bank : currentSettings.supplier;
      if (!currentMapping || stableDigest(currentMapping) !== prepared.mappingDigest) {
        throw new ConflictError("The statement mapping changed. Preview the import again.");
      }
      const canAccess =
        source.kind === "BILL" ? this.bills.canAccess(actor, tx) : this.claims.canAccess(actor, tx);
      if (!(await canAccess)) {
        throw new NotFoundError("The payment record is no longer available");
      }
      await this.keys.lock?.(action, actor.tenantId, key, tx);
      const replay = await this.keys.get(action, actor.tenantId, key, tx);
      if (replay) {
        const saved = receiptSchema.parse(replay.body);
        if (
          saved.fingerprint !== fingerprint ||
          saved.sourceId !== source.id ||
          saved.sourceKind !== source.kind
        ) {
          throw new ConflictError(
            "This external ID already belongs to different recorded evidence"
          );
        }
        if (
          !prepared.targets.some(
            (target) => target.source.kind === source.kind && target.source.id === source.id
          )
        ) {
          throw new NotFoundError("The payment record is no longer available");
        }
        return { outcome: "REPLAYED" as const };
      }

      const match = matchFinanceStatement(row, input.source, prepared.targets);
      const chosen = match.candidates.find(
        (target) =>
          target.source.kind === source.kind &&
          target.source.id === source.id &&
          target.revision === revision &&
          target.canRecord
      );
      if (!chosen) {
        throw new ConflictError("The chosen match changed. Preview the import again.");
      }
      const amountMinor = statementAmountAtScale(row, chosen.scale);
      if (amountMinor === null) {
        throw new ValidationError("The amount does not fit the record currency scale");
      }
      if (input.source === "BANK" && input.batchId && prepared.batchVersion !== null) {
        await this.payments.confirmImportedPayment(
          input.batchId,
          prepared.batchVersion,
          {
            action: "CONFIRM",
            source,
            revision,
            date: row.date,
            amountMinor,
            currency: row.currency,
            reference: row.externalId,
          },
          key,
          actor,
          tx
        );
      } else {
        if (input.source !== "SUPPLIER" || source.kind !== "BILL") {
          throw new ForbiddenError("Supplier credit recording is not available");
        }
        const separator = revision.indexOf(":");
        await this.topUps.credit(
          actor,
          source.id,
          {
            action: "RECORD",
            amountMinor,
            amountScale: chosen.scale,
            creditDate: row.date,
            currency: row.currency,
            expectedVersion: Number(revision.slice(0, separator)),
            commandId: randomUUID(),
            externalReference: row.externalId,
            supportingEvidence: `Imported from ${input.fileName}, row ${input.line}`,
          },
          tx,
          revision.slice(separator + 1)
        );
      }
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: "finance.statement-import.confirmed",
          entityType: source.kind === "BILL" ? "VendorBill" : "ExpenseClaim",
          entityId: source.id,
          metadata: {
            workspaceId: actor.workspaceId,
            source: input.source,
            fileDigest: input.fileDigest,
            line: input.line,
          },
        },
        tx
      );
      await this.keys.store(
        action,
        actor.tenantId,
        key,
        {
          body: { sourceId: source.id, sourceKind: source.kind, fingerprint },
        },
        tx
      );
      return { outcome: "RECORDED" as const };
    });
  }

  private async prepare(actor: StatementActor, input: FinanceStatementFile) {
    await this.workspaces.execute(actor);
    const settings = await this.settings.get(actor);
    const mapping = input.source === "BANK" ? settings.bank : settings.supplier;
    if (!mapping) {
      throw new ForbiddenError("This statement source is disabled in this workspace");
    }
    const fileDigest = stableDigest([
      input.source,
      input.fileName,
      input.content,
      input.batchId ?? null,
      input.billIds ?? [],
      mapping,
    ]);
    const mappingDigest = stableDigest(mapping);
    const parsed = parseFinanceStatement(input.content, mapping);
    if ("error" in parsed) {
      throw new ValidationError(fileErrors[parsed.error], {
        issue: parsed.error,
      });
    }
    if (input.source === "SUPPLIER") {
      if (!(await this.bills.canAccess(actor))) {
        throw new ForbiddenError("Supplier credit access denied");
      }
      if (input.batchId || !input.billIds?.length) {
        throw new ValidationError("Select the supplier bills to compare");
      }
      const targets = await Promise.all(
        [...new Set(input.billIds)].map(async (id): Promise<StatementTarget | null> => {
          const bill = await this.bills.reconciliation(actor, id);
          if (!bill) {
            return null;
          }
          const credit = await this.topUps.view(actor, id);
          if (credit.purpose !== "BALANCE_TOP_UP") {
            return null;
          }
          return {
            source: { kind: "BILL", id },
            revision: `${credit.version}:${bill.version}`,
            reference: bill.documentRef,
            aliases: credit.sourceReference ? [credit.sourceReference] : [],
            recorded: credit.credits.flatMap((entry) => {
              if (entry.reversal || entry.currency !== credit.currency) {
                return [];
              }
              const amountMinor = statementAmountAtScale(
                { amountMinor: entry.amountMinor, scale: entry.amountScale },
                credit.amountScale
              );
              return amountMinor === null ? [] : [{ date: entry.creditDate, amountMinor }];
            }),
            payee: bill.payee,
            currency: credit.currency,
            scale: credit.amountScale,
            availableMinor: Math.max(0, credit.paidMinor - credit.matchingCreditMinor),
            canRecord:
              credit.confirmationCurrent &&
              credit.creditStatus !== "MISMATCHED" &&
              credit.paidMinor > 0,
          };
        })
      );
      return {
        ...parsed,
        fileDigest,
        mappingDigest,
        batchVersion: null,
        targets: targets.filter((target) => target !== null),
      };
    }
    if (input.billIds?.length) {
      throw new ValidationError("Select a payment batch to compare bank entries");
    }
    if (!input.batchId && !(await this.canPreviewExpenses(actor))) {
      throw new ForbiddenError("Payment reconciliation access denied");
    }
    const [batch, preparation] = input.batchId
      ? await Promise.all([
          this.payments.get(input.batchId, actor),
          this.batches.get(input.batchId, actor),
        ])
      : ([null, null] as const);
    if (batch && batch.version !== preparation?.manifest.version) {
      throw new ConflictError("The batch changed. Preview the import again.");
    }
    const states = new Map(
      preparation?.lines.map(({ source, state }) => [paymentSourceKey(source), state])
    );
    const targets =
      batch?.lines.map((line): StatementTarget => {
        const state = states.get(paymentSourceKey(line.source));
        return {
          source: line.source,
          revision: line.revision,
          reference: line.documentRef,
          aliases: [],
          recorded: line.evidence
            .filter(({ reversedAt }) => !reversedAt)
            .map(({ paidOn, amountMinor }) => ({ date: paidOn, amountMinor })),
          payee: line.payee,
          currency: line.currency,
          scale: line.scale,
          availableMinor: line.outstandingMinor,
          canRecord: line.canConfirm && (state === "READY" || state === "STALE"),
        };
      }) ?? [];
    return { ...parsed, fileDigest, mappingDigest, batchVersion: batch?.version ?? null, targets };
  }

  private action(actor: StatementActor, { source }: FinanceStatementFile) {
    return `finance.statement-import:${actor.workspaceId}:${source}`;
  }

  private rowKey(row: FinanceStatementRow) {
    return stableDigest(normalizeStatementId(row.externalId));
  }

  private today() {
    return this.clock.now().toISOString().slice(0, 10);
  }

  private async canPreviewExpenses(actor: StatementActor) {
    const [{ permissions }, enabled] = await Promise.all([
      this.permissions.execute(actor),
      this.entitlements.isAppEnabled(actor.tenantId, "expenses"),
    ]);
    return (
      enabled &&
      !permissions.denied.includes("expenses.write") &&
      (permissions.allowAll || permissions.allowed.includes("expenses.write"))
    );
  }
}

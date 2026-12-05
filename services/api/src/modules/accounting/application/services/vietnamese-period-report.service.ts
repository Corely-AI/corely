import { createHash } from "node:crypto";
import {
  FinalizeVietnamesePeriodReportInputSchema,
  VietnamesePeriodExportMetadataSchema,
  VietnamesePeriodExportSchema,
  VietnamesePeriodReportSchema,
  type FinalizeVietnamesePeriodReportInput,
  type VietnamesePeriodExport,
  type VietnamesePeriodReportView,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
} from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { buildVietnamesePeriodReport } from "../../domain/vietnamese-period-report";
import {
  ACCOUNTING_LEDGER_TRANSACTION,
  type AccountingLedgerTransaction,
} from "../ports/accounting-ledger-transaction.port";
import {
  ACCOUNTING_PERIOD_REPO_PORT,
  ACCOUNTING_SETTINGS_REPO_PORT,
  type AccountingPeriodRepoPort,
  type AccountingSettingsRepoPort,
} from "../ports/accounting-repository.port";
import {
  VIETNAMESE_PERIOD_REPORT_SOURCE,
  type VietnamesePeriodReportSourcePort,
} from "../ports/vietnamese-period-report-source.port";

type Scope = { tenantId: string; userId: string; legalEntityId: string };
const maxExportBytes = 950_000;
const ExportIndexSchema = z.array(VietnamesePeriodExportMetadataSchema);

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

@Injectable()
export class VietnamesePeriodReportService {
  constructor(
    @Inject(ACCOUNTING_LEDGER_TRANSACTION) private readonly ledger: AccountingLedgerTransaction,
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT) private readonly settings: AccountingSettingsRepoPort,
    @Inject(ACCOUNTING_PERIOD_REPO_PORT) private readonly periods: AccountingPeriodRepoPort,
    @Inject(VIETNAMESE_PERIOD_REPORT_SOURCE)
    private readonly source: VietnamesePeriodReportSourcePort,
    @Inject(EXT_KV_PORT) private readonly storage: ExtKvPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async get(periodId: string, scope: Scope): Promise<VietnamesePeriodReportView> {
    const exports = await this.readIndex(scope, periodId);
    try {
      const report = await this.ledger.readSnapshot((tx) => this.build(periodId, scope, tx));
      return { report, reportHash: report ? hash(report) : null, exports };
    } catch (error) {
      if (error instanceof ValidationError || error instanceof z.ZodError) {
        return { report: null, reportHash: null, reportUnavailable: true, exports };
      }
      throw error;
    }
  }

  create(
    periodId: string,
    input: FinalizeVietnamesePeriodReportInput,
    scope: Scope
  ): Promise<VietnamesePeriodExport> {
    const request = FinalizeVietnamesePeriodReportInputSchema.parse(input);
    return this.ledger.withLedger(scope.tenantId, async (tx) => {
      const report = await this.build(periodId, scope, tx);
      if (
        !report ||
        report.period.closedAt !== request.reviewedCloseAt ||
        hash(report) !== request.reviewedReportHash
      ) {
        throw new ConflictError(
          "The reviewed close has changed. Open the latest closed report before exporting."
        );
      }
      if (report.reviewIssues.some(({ kind }) => kind !== "COMPARATIVE_MISSING")) {
        throw new ValidationError(
          "Resolve the account and supplier or customer review items before export."
        );
      }
      const disclosures = request.disclosures;
      const documentHash = hash({ report, disclosures });
      const existing = await this.storage.get(this.key(scope, periodId, documentHash), tx);
      if (existing) {
        return this.restore(existing.value, scope, periodId, documentHash);
      }
      const exported = VietnamesePeriodExportSchema.parse({
        metadata: {
          id: documentHash,
          documentHash,
          periodId,
          createdBy: scope.userId,
          createdAt: this.clock.now().toISOString(),
        },
        report,
        disclosures,
      });
      if (Buffer.byteLength(JSON.stringify(exported), "utf8") > maxExportBytes) {
        throw new ValidationError("This close exceeds the pilot's maximum export size.");
      }
      await this.storage.set({ ...this.key(scope, periodId, documentHash), value: exported }, tx);
      await this.storage.set(
        { ...this.historyScope(scope, periodId), key: documentHash, value: exported.metadata },
        tx
      );
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "accounting.period.vietnamese-package-exported",
          entityType: "AccountingPeriod",
          entityId: periodId,
          metadata: {
            documentHash,
            legalEntityId: scope.legalEntityId,
            reportVersion: report.version,
          },
        },
        tx
      );
      return exported;
    });
  }

  async download(
    periodId: string,
    exportId: string,
    scope: Scope
  ): Promise<VietnamesePeriodExport> {
    const result = await this.storage.get(this.key(scope, periodId, exportId));
    if (!result || exportId === "history") {
      throw new NotFoundError("The reviewed export was not found.");
    }
    return this.restore(result.value, scope, periodId, exportId);
  }

  private async build(periodId: string, scope: Scope, tx: TransactionContext) {
    const settings = await this.settings.findByTenant(scope.tenantId, tx);
    const profile = settings?.reportingProfile;
    if (
      profile?.jurisdiction !== "VN" ||
      profile.legalEntityId !== scope.legalEntityId ||
      settings?.baseCurrency !== "VND"
    ) {
      throw new ForbiddenError(
        "The verified Vietnamese legal entity must own the reporting ledger."
      );
    }
    const period = await this.periods.findById(scope.tenantId, periodId, tx);
    if (!period || !period.startDate.startsWith(`${profile.fiscalYear}-`)) {
      throw new NotFoundError("The Vietnamese pilot period was not found.");
    }
    if (period.status !== "Closed" || !period.closedAt) {
      return null;
    }
    const lines = await this.source.readLines(
      scope.tenantId,
      scope.legalEntityId,
      period.endDate,
      tx
    );
    return VietnamesePeriodReportSchema.parse(
      buildVietnamesePeriodReport({
        lines,
        profile,
        period: {
          id: period.id,
          name: period.name,
          fromDate: period.startDate,
          toDate: period.endDate,
          closedAt: period.closedAt.toISOString(),
        },
      })
    );
  }

  private async readIndex(scope: Scope, periodId: string) {
    const [separate, legacy] = await Promise.all([
      this.storage.list(this.historyScope(scope, periodId)),
      this.storage.get(this.key(scope, periodId, "history")),
    ]);
    const metadata = new Map(
      (legacy ? ExportIndexSchema.parse(legacy.value) : []).map((item) => [item.id, item])
    );
    for (const { value } of separate) {
      const item = VietnamesePeriodExportMetadataSchema.parse(value);
      metadata.set(item.id, item);
    }
    return [...metadata.values()].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)
    );
  }

  private historyScope(scope: Scope, periodId: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "accounting",
      scope: `vn-report-history:${scope.legalEntityId}:${periodId}`,
    };
  }

  private key(scope: Scope, periodId: string, key: string) {
    return {
      tenantId: scope.tenantId,
      moduleId: "accounting",
      scope: `vn-report:${scope.legalEntityId}:${periodId}`,
      key,
    };
  }

  private restore(value: unknown, scope: Scope, periodId: string, documentHash: string) {
    const exported = VietnamesePeriodExportSchema.parse(value);
    const { report, disclosures, metadata } = exported;
    if (
      report.profile.legalEntityId !== scope.legalEntityId ||
      report.period.id !== periodId ||
      metadata.periodId !== periodId ||
      metadata.id !== documentHash ||
      metadata.documentHash !== documentHash ||
      hash({ report, disclosures }) !== documentHash
    ) {
      throw new ConflictError("The stored accounting export did not pass its integrity check.");
    }
    return exported;
  }
}

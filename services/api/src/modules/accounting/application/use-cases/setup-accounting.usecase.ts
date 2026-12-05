import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  type AccountingReportingProfile,
  type SetupAccountingInput,
  type SetupAccountingOutput,
} from "@corely/contracts";
import {
  BaseUseCase,
  ConflictError,
  ForbiddenError,
  RequireTenant,
  ValidationError,
  ok,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type UnitOfWorkPort,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import type {
  AccountingPeriodRepoPort,
  AccountingSettingsRepoPort,
  LedgerAccountRepoPort,
} from "../ports/accounting-repository.port";
import type { AccountingSetupRepoPort } from "../ports/accounting-setup-repository.port";
import { mapAccountToDto, mapPeriodToDto, mapSettingsToDto } from "../mappers/accounting.mapper";
import { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";
import { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import { getCoaTemplate } from "../../domain/coa-templates";
import { VIETNAMESE_TT133_SERVICE_CHART } from "../../domain/vietnamese-tt133-chart";
import { GERMAN_SKR03_SERVICE_CHART, germanPeriodName } from "../../domain/german-skr03-chart";
import type { TemplateAccount } from "../../domain/accounting.types";

const PROFILE_CHART: Record<
  AccountingReportingProfile["jurisdiction"],
  readonly TemplateAccount[]
> = {
  VN: VIETNAMESE_TT133_SERVICE_CHART,
  DE: GERMAN_SKR03_SERVICE_CHART,
};

const PROFILE_PERIOD_NAME: Record<
  AccountingReportingProfile["jurisdiction"],
  (year: number, monthIndex: number) => string
> = {
  VN: (year, monthIndex) => `Tháng ${monthIndex + 1}/${year}`,
  DE: germanPeriodName,
};

const PROFILE_ACTIVATION_AUDIT: Record<AccountingReportingProfile["jurisdiction"], string> = {
  VN: "accounting.vietnamese-pilot.activated",
  DE: "accounting.german-profile.activated",
};

type Deps = {
  logger: LoggerPort;
  settingsRepo: AccountingSettingsRepoPort;
  accountRepo: LedgerAccountRepoPort;
  periodRepo: AccountingPeriodRepoPort;
  setupRepo: AccountingSetupRepoPort;
  uow: UnitOfWorkPort;
  audit: AuditPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
};

@RequireTenant()
export class SetupAccountingUseCase extends BaseUseCase<
  SetupAccountingInput,
  SetupAccountingOutput
> {
  constructor(protected readonly deps: Deps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: SetupAccountingInput,
    ctx: UseCaseContext
  ): Promise<Result<SetupAccountingOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    const now = this.deps.clock.now();
    const reportingProfile = this.buildReportingProfile(input, ctx, now);

    const existing = await this.deps.settingsRepo.findByTenant(tenantId);
    if (existing) {
      return ok(await this.existingSetup(existing, reportingProfile, ctx));
    }

    const settings = AccountingSettingsAggregate.create({
      id: this.deps.idGenerator.newId(),
      tenantId,
      baseCurrency: input.baseCurrency,
      fiscalYearStartMonthDay: input.fiscalYearStartMonthDay,
      periodLockingEnabled: input.periodLockingEnabled,
      entryNumberPrefix: input.entryNumberPrefix,
      reportingProfile,
      now,
    });

    const template = reportingProfile
      ? PROFILE_CHART[reportingProfile.jurisdiction]
      : getCoaTemplate(input.template || "standard");
    const accounts = template.map((account) =>
      LedgerAccountAggregate.create({
        id: this.deps.idGenerator.newId(),
        tenantId,
        ...account,
        isActive: true,
        now,
      })
    );
    const periods = reportingProfile
      ? this.generateProfilePeriods(tenantId, reportingProfile, now)
      : this.generatePeriodsForCurrentYear(tenantId, input.fiscalYearStartMonthDay, now);

    const created = await this.deps.uow.withinTransaction(async (tx) => {
      const inserted = await this.deps.setupRepo.create(settings, accounts, periods, tx);
      if (inserted && reportingProfile) {
        await this.deps.audit.log(
          {
            tenantId,
            userId: reportingProfile.confirmedBy,
            action: PROFILE_ACTIVATION_AUDIT[reportingProfile.jurisdiction],
            entityType: "AccountingSettings",
            entityId: settings.id,
            metadata: { ...reportingProfile, workspaceId: ctx.workspaceId },
          },
          tx
        );
      }
      return inserted;
    });

    if (!created) {
      const configured = await this.deps.settingsRepo.findByTenant(tenantId);
      if (!configured) {
        throw new ConflictError("Accounting setup changed during activation. Retry setup.");
      }
      return ok(await this.existingSetup(configured, reportingProfile, ctx));
    }

    return ok({
      settings: mapSettingsToDto(settings),
      periods: periods.map(mapPeriodToDto),
      accounts: accounts.map(mapAccountToDto),
    });
  }

  private buildReportingProfile(
    input: SetupAccountingInput,
    ctx: UseCaseContext,
    now: Date
  ): AccountingReportingProfile | undefined {
    if (input.vietnamesePilot && input.germanProfile) {
      throw new ValidationError("Choose one statutory accounting profile.");
    }
    const requested = input.vietnamesePilot ?? input.germanProfile;
    if (!requested) {
      return undefined;
    }
    const jurisdiction = input.germanProfile ? "DE" : "VN";
    const actor = ctx.userId;
    if (
      !actor ||
      !ctx.workspaceId ||
      ctx.metadata?.accountingLegalEntityId !== requested.legalEntityId
    ) {
      throw new ForbiddenError(
        jurisdiction === "DE"
          ? "The verified German company is required for German accounting setup."
          : "The verified Vietnamese legal entity is required for pilot setup."
      );
    }
    const identity = {
      legalEntityId: requested.legalEntityId,
      confirmedBy: actor,
      confirmedAt: now.toISOString(),
    };

    const pilot = input.vietnamesePilot;
    if (pilot) {
      if (
        input.baseCurrency !== "VND" ||
        input.fiscalYearStartMonthDay !== "01-01" ||
        !input.periodLockingEnabled ||
        pilot.profileVersion !== VIETNAMESE_ACCOUNTING_PROFILE_VERSION ||
        pilot.fiscalYear !== VIETNAMESE_ACCOUNTING_FISCAL_YEAR ||
        pilot.accountantConfirmed !== true
      ) {
        throw new ValidationError(
          "Confirm the Vietnamese pilot profile for fiscal year 2026 in VND with period locking enabled."
        );
      }
      return {
        ...identity,
        jurisdiction: "VN",
        regime: "TT133",
        fiscalYear: pilot.fiscalYear,
        profileVersion: pilot.profileVersion,
      };
    }

    const german = input.germanProfile;
    if (
      !german ||
      input.baseCurrency !== "EUR" ||
      input.fiscalYearStartMonthDay !== "01-01" ||
      !input.periodLockingEnabled ||
      german.profileVersion !== GERMAN_ACCOUNTING_PROFILE_VERSION ||
      german.accountantConfirmed !== true
    ) {
      throw new ValidationError(
        "Confirm the German SKR03 profile in EUR with a calendar fiscal year and period locking enabled."
      );
    }
    return {
      ...identity,
      jurisdiction: "DE",
      regime: "HGB",
      chartOfAccounts: "SKR03",
      fiscalYear: german.fiscalYear,
      profileVersion: german.profileVersion,
    };
  }

  private async existingSetup(
    settings: AccountingSettingsAggregate,
    requested: AccountingReportingProfile | undefined,
    ctx: UseCaseContext
  ): Promise<SetupAccountingOutput> {
    const configured = settings.reportingProfile;
    if (
      configured &&
      (!ctx.userId ||
        !ctx.workspaceId ||
        ctx.metadata?.accountingLegalEntityId !== configured.legalEntityId)
    ) {
      throw new ForbiddenError("The verified legal entity is required for this accounting ledger.");
    }
    if (
      requested &&
      (!configured ||
        configured.jurisdiction !== requested.jurisdiction ||
        configured.legalEntityId !== requested.legalEntityId ||
        configured.fiscalYear !== requested.fiscalYear ||
        configured.profileVersion !== requested.profileVersion)
    ) {
      throw new ConflictError("The accounting ledger already has a different configuration.");
    }
    const tenantId = settings.tenantId;
    const [accounts, periods] = await Promise.all([
      this.deps.accountRepo.list(tenantId, { limit: 1000 }),
      this.deps.periodRepo.list(tenantId),
    ]);
    return {
      settings: mapSettingsToDto(settings),
      periods: periods.map(mapPeriodToDto),
      accounts: accounts.accounts.map(mapAccountToDto),
    };
  }

  private generateProfilePeriods(
    tenantId: string,
    profile: AccountingReportingProfile,
    now: Date
  ): AccountingPeriodAggregate[] {
    const year = profile.fiscalYear;
    const periodName = PROFILE_PERIOD_NAME[profile.jurisdiction];
    return Array.from({ length: 12 }, (_, month) =>
      AccountingPeriodAggregate.create({
        id: this.deps.idGenerator.newId(),
        tenantId,
        fiscalYearId: `FY${year}`,
        name: periodName(year, month),
        startDate: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
        endDate: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
        now,
      })
    );
  }

  private generatePeriodsForCurrentYear(
    tenantId: string,
    fiscalYearStartMonthDay: string,
    now: Date
  ): AccountingPeriodAggregate[] {
    const [startMonth, startDay] = fiscalYearStartMonthDay.split("-").map(Number);
    const currentYear = now.getFullYear();

    // Determine fiscal year start
    let fiscalYearStart = new Date(currentYear, startMonth - 1, startDay);
    if (fiscalYearStart > now) {
      fiscalYearStart = new Date(currentYear - 1, startMonth - 1, startDay);
    }

    const fiscalYearId = `FY${fiscalYearStart.getFullYear()}`;

    // Generate 12 monthly periods
    const periods: AccountingPeriodAggregate[] = [];
    for (let i = 0; i < 12; i++) {
      const periodStart = new Date(fiscalYearStart);
      periodStart.setMonth(periodStart.getMonth() + i);

      const periodEnd = new Date(periodStart);
      periodEnd.setMonth(periodEnd.getMonth() + 1);
      periodEnd.setDate(periodEnd.getDate() - 1);

      const monthName = periodStart.toLocaleDateString("en-US", {
        month: "short",
        year: "numeric",
      });

      periods.push(
        AccountingPeriodAggregate.create({
          id: this.deps.idGenerator.newId(),
          tenantId,
          fiscalYearId,
          name: monthName,
          startDate: periodStart.toISOString().split("T")[0],
          endDate: periodEnd.toISOString().split("T")[0],
          now,
        })
      );
    }

    return periods;
  }
}

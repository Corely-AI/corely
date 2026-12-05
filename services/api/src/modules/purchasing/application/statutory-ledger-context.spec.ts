import { describe, expect, it, vi } from "vitest";
import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  type AccountingReportingProfile,
} from "@corely/contracts";
import {
  purchasingLedgerContext,
  type StatutoryLedgerContextDeps,
} from "./statutory-ledger-context";

const germanProfile: AccountingReportingProfile = {
  jurisdiction: "DE",
  regime: "HGB",
  chartOfAccounts: "SKR03",
  legalEntityId: "le-de",
  fiscalYear: 2026,
  profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
  confirmedBy: "user-1",
  confirmedAt: "2026-12-01T10:00:00.000Z",
};
const ctx = { tenantId: "tenant-1", workspaceId: "workspace-1", userId: "user-1" };

function deps(profile: AccountingReportingProfile | undefined, legalEntityId = "le-de") {
  return {
    accounting: {
      getSetupStatus: {
        getStatus: vi.fn(async () => ({ isSetup: true, settings: { reportingProfile: profile } })),
      },
    },
    workspaces: {
      getWorkspaceByIdWithLegalEntity: vi.fn(async () => ({
        id: "workspace-1",
        tenantId: "tenant-1",
        legalEntityId,
        legalEntity: { id: legalEntityId, tenantId: "tenant-1" },
      })),
    },
  } as unknown as StatutoryLedgerContextDeps;
}

describe("purchasingLedgerContext", () => {
  it("leaves ledgers without a statutory profile untouched", async () => {
    await expect(purchasingLedgerContext(ctx, deps(undefined))).resolves.toBe(ctx);
  });

  it("binds German ledger postings to the verified workspace entity", async () => {
    await expect(purchasingLedgerContext(ctx, deps(germanProfile))).resolves.toMatchObject({
      metadata: { accountingLegalEntityId: "le-de", accountingManagedSource: "Purchasing" },
    });
  });

  it("refuses a workspace that belongs to another legal entity or has no workspace", async () => {
    await expect(purchasingLedgerContext(ctx, deps(germanProfile, "le-other"))).resolves.toBeNull();
    await expect(
      purchasingLedgerContext({ ...ctx, workspaceId: undefined }, deps(germanProfile))
    ).resolves.toBeNull();
  });
});

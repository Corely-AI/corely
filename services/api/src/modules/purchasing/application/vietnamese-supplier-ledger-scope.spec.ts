import { describe, expect, it, vi } from "vitest";
import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  type AccountingReportingProfile,
} from "@corely/contracts";
import { resolveVietnameseSupplierLedger } from "./vietnamese-supplier-ledger-scope";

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

describe("resolveVietnameseSupplierLedger", () => {
  it("leaves German ledgers on the standard purchasing path", async () => {
    const deps = {
      accounting: {
        getSetupStatus: {
          getStatus: vi.fn(async () => ({
            isSetup: true,
            settings: { reportingProfile: germanProfile },
          })),
        },
      },
      entitlements: { isAppEnabled: vi.fn(async () => true) },
      workspaces: { getWorkspaceByIdWithLegalEntity: vi.fn() },
    };

    await expect(
      resolveVietnameseSupplierLedger(
        { tenantId: "tenant-1", workspaceId: "workspace-1" },
        deps as unknown as Parameters<typeof resolveVietnameseSupplierLedger>[1],
        true
      )
    ).resolves.toBeNull();
    expect(deps.workspaces.getWorkspaceByIdWithLegalEntity).not.toHaveBeenCalled();
  });
});

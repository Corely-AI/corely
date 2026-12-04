import { ForbiddenException, type ExecutionContext } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import {
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "@corely/contracts";
import { describe, expect, it, vi } from "vitest";
import { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, REQUIRE_PERMISSION } from "../../../identity/adapters/http/rbac.guard";
import { accountingPermissions } from "../../accounting.permissions";
import { AccountingController } from "./accounting.controller";
import type { WorkspaceRepositoryPort } from "../../../workspaces/public";
import {
  AccountingAccessGuard,
  AccountingPilotScope,
  getAccountingContext,
  getAccountingPilotContext,
  type AccountingRequest,
} from "./accounting-access.guard";

vi.mock("../../application/services/opening-balances.service", () => ({
  OpeningBalancesService: class OpeningBalancesService {},
}));

class AccountingRoute {
  legacyRead() {}

  @AccountingPilotScope("setup")
  setup() {}

  @AccountingPilotScope("active")
  approval() {}
}

const tenantId = "tenant";
const legalEntityId = "entity";
const userId = "accountant";
const workspaceId = "workspace";
const now = new Date("2026-12-01T10:00:00.000Z");

function reportSettings(bound: boolean) {
  return AccountingSettingsAggregate.create({
    id: "settings",
    tenantId,
    baseCurrency: bound ? "VND" : "EUR",
    fiscalYearStartMonthDay: "01-01",
    periodLockingEnabled: true,
    entryNumberPrefix: "JE",
    now,
    ...(bound
      ? {
          reportingProfile: {
            legalEntityId,
            jurisdiction: "VN",
            regime: "TT133",
            fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
            profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
            confirmedAt: now.toISOString(),
            confirmedBy: userId,
          },
        }
      : {}),
  });
}

function request(overrides: Partial<AccountingRequest> = {}): AccountingRequest {
  return {
    user: { tenantId, userId },
    headers: { "x-workspace-id": workspaceId },
    params: {},
    query: {},
    ...overrides,
  } as AccountingRequest;
}

function execution(req: AccountingRequest, method: keyof AccountingRoute): ExecutionContext {
  return {
    getHandler: () => AccountingRoute.prototype[method],
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function fixture(options: { bound?: boolean; enabled?: boolean; workspaceEntityId?: string } = {}) {
  const resolvedEntityId = options.workspaceEntityId ?? legalEntityId;
  const settings = { findByTenant: vi.fn(async () => reportSettings(options.bound === true)) };
  const getWorkspaceByIdWithLegalEntity = vi.fn<
    WorkspaceRepositoryPort["getWorkspaceByIdWithLegalEntity"]
  >(async () => ({
    id: workspaceId,
    tenantId,
    legalEntityId: resolvedEntityId,
    name: "Vietnam service pilot",
    onboardingStatus: "NEW",
    createdAt: now,
    updatedAt: now,
    legalEntity: {
      id: resolvedEntityId,
      tenantId,
      legalName: "Example VN Company",
      currency: "VND",
      countryCode: "VN",
      kind: "COMPANY",
      createdAt: now,
      updatedAt: now,
    },
  }));
  const entitlements = { isAppEnabled: vi.fn(async () => options.enabled === true) };
  const guard = new AccountingAccessGuard(
    new Reflector(),
    settings,
    { getWorkspaceByIdWithLegalEntity },
    entitlements
  );
  return { guard, settings, getWorkspaceByIdWithLegalEntity, entitlements };
}

describe("Accounting request scope", () => {
  it("binds controller reads, setup and approval to distinct permissions", () => {
    const reflector = new Reflector();
    const routes = AccountingController.prototype;
    expect(reflector.get(GUARDS_METADATA, AccountingController)).toEqual([
      AuthGuard,
      RbacGuard,
      AccountingAccessGuard,
    ]);
    const permissionFor = (route: keyof AccountingController) =>
      reflector.getAllAndOverride(REQUIRE_PERMISSION, [routes[route], AccountingController]);
    expect(permissionFor("listEntries")).toBe(accountingPermissions.read);
    expect(permissionFor("setup")).toBe(accountingPermissions.setup);
    expect(permissionFor("approveOpeningBalances")).toBe(accountingPermissions.approveOpening);
    expect(permissionFor("getEntry")).toBe(accountingPermissions.read);
    expect(permissionFor("createEntry")).toBe(accountingPermissions.manage);
    expect(permissionFor("postEntry")).toBe(accountingPermissions.post);
    expect(permissionFor("reverseEntry")).toBe(accountingPermissions.post);
    expect(permissionFor("closePeriod")).toBe(accountingPermissions.period);
    expect(permissionFor("reopenPeriod")).toBe(accountingPermissions.period);
  });

  it("uses the authenticated tenant for legacy reads", async () => {
    const { guard, settings, entitlements } = fixture();
    const req = request({
      headers: { "x-workspace-id": workspaceId, "x-tenant-id": "different-tenant" },
      query: { tenantId: "another-tenant" },
    });

    await expect(guard.canActivate(execution(req, "legacyRead"))).resolves.toBe(true);
    expect(settings.findByTenant).toHaveBeenCalledWith(tenantId);
    expect(getAccountingContext(req)).toMatchObject({ tenantId, userId });
    expect(entitlements.isAppEnabled).not.toHaveBeenCalled();
  });

  it("rejects a request without an authenticated tenant", async () => {
    const { guard, settings } = fixture();
    const req = request({ user: { userId } });

    await expect(guard.canActivate(execution(req, "legacyRead"))).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(settings.findByTenant).not.toHaveBeenCalled();
  });

  it("resolves the enabled workspace entity for pilot setup", async () => {
    const { guard, getWorkspaceByIdWithLegalEntity, entitlements } = fixture({ enabled: true });
    const req = request({ body: { vietnamesePilot: { legalEntityId: "request-selector" } } });

    await expect(guard.canActivate(execution(req, "setup"))).resolves.toBe(true);
    expect(entitlements.isAppEnabled).toHaveBeenCalledWith(tenantId, "accounting");
    expect(getWorkspaceByIdWithLegalEntity).toHaveBeenCalledWith(tenantId, workspaceId);
    expect(getAccountingContext(req).metadata?.accountingLegalEntityId).toBe(legalEntityId);
  });

  it("requires pilot enablement to set up or read a pilot ledger", async () => {
    const { guard: setup } = fixture();
    const { guard: read } = fixture({ bound: true });
    const setupRequest = request({ body: { vietnamesePilot: {} } });

    await expect(setup.canActivate(execution(setupRequest, "setup"))).rejects.toBeInstanceOf(
      ForbiddenException
    );
    await expect(read.canActivate(execution(request(), "legacyRead"))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });

  it("rejects another legal entity in the same tenant", async () => {
    const { guard } = fixture({ bound: true, enabled: true, workspaceEntityId: "other-entity" });
    const req = request();

    await expect(guard.canActivate(execution(req, "legacyRead"))).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(() => getAccountingContext(req)).toThrow(ForbiddenException);
  });

  it("binds opening-balance actors to the active ledger and verified entity", async () => {
    const { guard } = fixture({ bound: true, enabled: true });
    const req = request();

    await expect(guard.canActivate(execution(req, "approval"))).resolves.toBe(true);
    expect(getAccountingPilotContext(req)).toEqual({ tenantId, userId, legalEntityId });

    const { guard: inactive } = fixture({ enabled: true });
    await expect(inactive.canActivate(execution(request(), "approval"))).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });
});

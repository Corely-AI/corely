import {
  type CanActivate,
  type ExecutionContext,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  ACCOUNTING_PROFILE_COUNTRY,
  ACCOUNTING_PROFILE_CURRENCY,
  type AccountingJurisdiction,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { TenantEntitlementService } from "../../../platform/public";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/public";
import { toUseCaseContext, type ContextAwareRequest } from "../../../../shared/request-context";
import { ACCOUNTING_APP_ID } from "../../accounting.manifest";
import {
  ACCOUNTING_SETTINGS_REPO_PORT,
  type AccountingSettingsRepoPort,
} from "../../application/ports/accounting-repository.port";

const accountingScope = Symbol("verifiedAccountingScope");
const pilotScope = Symbol("accountingPilotScope");

type AccountingScope = UseCaseContext & {
  tenantId: string;
  userId: string;
  legalEntityId?: string;
};

export type AccountingRequest = ContextAwareRequest & { [accountingScope]?: AccountingScope };

export const AccountingPilotScope = (mode: "setup" | "active") => SetMetadata(pilotScope, mode);

export function getAccountingContext(request: AccountingRequest): AccountingScope {
  const scope = request[accountingScope];
  if (!scope) {
    throw new ForbiddenException("An authorized accounting scope is required.");
  }
  return scope;
}

export function getAccountingPilotContext(request: AccountingRequest) {
  const { tenantId, userId, legalEntityId } = getAccountingContext(request);
  if (!legalEntityId) {
    throw new ForbiddenException("An authorized accounting legal entity is required.");
  }
  return { tenantId, userId, legalEntityId };
}

function requestedProfileJurisdiction(
  body: Record<string, unknown> | undefined
): AccountingJurisdiction | undefined {
  if (body?.germanProfile !== undefined) {
    return "DE";
  }
  if (body?.vietnamesePilot !== undefined) {
    return "VN";
  }
  return undefined;
}

@Injectable()
export class AccountingAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT)
    private readonly settingsRepo: Pick<AccountingSettingsRepoPort, "findByTenant">,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaceRepo: Pick<
      WorkspaceRepositoryPort,
      "getWorkspaceByIdWithLegalEntity"
    >,
    @Inject(TenantEntitlementService)
    private readonly entitlement: Pick<TenantEntitlementService, "isAppEnabled">
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    const request = execution.switchToHttp().getRequest<AccountingRequest>();
    const principal = request.user;
    if (!principal?.tenantId || !principal.userId || request.publicContext) {
      throw new ForbiddenException("An authenticated tenant is required.");
    }

    // AuthGuard and RbacGuard already authorize the selected workspace. Tenant identity
    // always comes from the authenticated principal, even if a selector is absent.
    const context: AccountingScope = {
      ...toUseCaseContext(request),
      tenantId: principal.tenantId,
      userId: principal.userId,
    };
    const mode = this.reflector.get<"setup" | "active" | undefined>(
      pilotScope,
      execution.getHandler()
    );
    const settings = await this.settingsRepo.findByTenant(principal.tenantId);
    const boundEntityId = settings?.reportingProfile?.legalEntityId;
    const body = request.body as Record<string, unknown> | undefined;
    const requestedJurisdiction = mode === "setup" ? requestedProfileJurisdiction(body) : undefined;
    const pilotSetup = requestedJurisdiction !== undefined;
    const workspace = context.workspaceId
      ? await this.workspaceRepo.getWorkspaceByIdWithLegalEntity(
          principal.tenantId,
          context.workspaceId
        )
      : null;

    if (mode === "active" && !boundEntityId) {
      throw new ForbiddenException(
        "Set up a statutory accounting ledger for this company before using opening balances."
      );
    }
    if (context.workspaceId && (!workspace || workspace.tenantId !== principal.tenantId)) {
      throw new ForbiddenException(
        "The selected accounting workspace does not belong to this tenant."
      );
    }

    // Older Accounting releases persisted ledgers using the authorized workspace key.
    // Keep their records separate and never accept a client-supplied storage key.
    if (mode !== "active" && workspace && workspace.id !== principal.tenantId) {
      const legacySettings = await this.settingsRepo.findByTenant(workspace.id);
      if (legacySettings && !legacySettings.reportingProfile) {
        if (pilotSetup) {
          throw new ConflictException(
            "This workspace already has a legacy accounting ledger. Use an approved fresh ledger for the statutory profile."
          );
        }
        request[accountingScope] = { ...context, tenantId: legacySettings.tenantId };
        return true;
      }
    }
    if (!boundEntityId && !pilotSetup) {
      request[accountingScope] = context;
      return true;
    }

    if (
      !context.workspaceId ||
      !(await this.entitlement.isAppEnabled(principal.tenantId, ACCOUNTING_APP_ID))
    ) {
      throw new ForbiddenException("Accounting is unavailable in this workspace.");
    }

    const entity = workspace?.legalEntity;
    if (
      !workspace ||
      workspace.tenantId !== principal.tenantId ||
      !entity ||
      entity.tenantId !== principal.tenantId ||
      workspace.legalEntityId !== entity.id ||
      (boundEntityId && entity.id !== boundEntityId) ||
      (requestedJurisdiction &&
        (entity.kind !== "COMPANY" ||
          entity.countryCode !== ACCOUNTING_PROFILE_COUNTRY[requestedJurisdiction] ||
          entity.currency !== ACCOUNTING_PROFILE_CURRENCY[requestedJurisdiction]))
    ) {
      throw new ForbiddenException("The selected legal entity cannot use this accounting ledger.");
    }

    request[accountingScope] = {
      ...context,
      legalEntityId: entity.id,
      metadata: { ...context.metadata, accountingLegalEntityId: entity.id },
    };
    return true;
  }
}

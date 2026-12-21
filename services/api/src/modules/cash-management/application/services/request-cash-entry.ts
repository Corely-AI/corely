import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import {
  CreateCashEntryInputSchema,
  DraftCashBookkeepingEntrySchema,
  type DraftCashBookkeepingEntry,
} from "@corely/contracts";
import { AUDIT_PORT, isOk, type AuditPort, type TransactionContext } from "@corely/kernel";
import { z } from "zod";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import {
  CASH_ENTRY_CONFIRMATION_REPO,
  CASH_REGISTER_REPO,
  type CashEntryConfirmationRepoPort,
  type CashRegisterRepoPort,
} from "../ports/cash-management.ports";
import { CreateCashEntryUseCase } from "../use-cases/create-cash-entry.usecase";

type Workspace = { tenantId: string; workspaceId: string };
type Actor = Workspace & { userId: string };
const requestCandidate = z.object({
  origin: z.literal("operational-request"),
  proposal: DraftCashBookkeepingEntrySchema,
  registerName: z.string(),
  counterAccountLabel: z.string(),
});

@Injectable()
export class RequestCashEntry {
  constructor(
    @Inject(CASH_REGISTER_REPO) private readonly registers: CashRegisterRepoPort,
    @Inject(CASH_ENTRY_CONFIRMATION_REPO)
    private readonly confirmations: CashEntryConfirmationRepoPort,
    private readonly createEntry: CreateCashEntryUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async authorize(actor: Actor, write: boolean, tx: TransactionContext) {
    const { permissions } = await this.permissions.execute(actor, tx);
    const grants = {
      allowAll: permissions.allowAll,
      allowed: new Set(permissions.allowed),
      denied: new Set(permissions.denied),
    };
    const apps = await this.entitlements.getTenantEntitlement(actor.tenantId, tx);
    if (
      !apps.isAppEnabled("cash-management") ||
      !hasPermission(grants, "cash.read") ||
      (write && !hasPermission(grants, "cash.write"))
    ) {
      throw new ForbiddenException("Cash Management access denied");
    }
  }

  async listRegisters(actor: Actor) {
    const registers = await this.registers.listRegisters(actor.tenantId, actor.workspaceId);
    return registers
      .filter(({ currency }) => currency === "EUR")
      .map(({ id, name }) => ({ id, name }));
  }

  async prepare(
    proposal: DraftCashBookkeepingEntry,
    businessDate: string,
    counterAccountLabel: string,
    actor: Actor & { agentId: string },
    tx: TransactionContext
  ) {
    await this.authorize(actor, true, tx);
    const register = await this.euroRegister(actor, proposal.registerId, tx);
    const payload: z.infer<typeof requestCandidate> = {
      origin: "operational-request",
      proposal,
      registerName: register.name,
      counterAccountLabel,
    };
    const confirmation = await this.confirmations.createEntryConfirmation(
      {
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        registerId: register.id,
        conversationId: null,
        preparedByUserId: actor.userId,
        businessDate,
        candidatePayload: payload,
        candidateHash: stableDigest(payload),
        version: 1,
        status: "PENDING",
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
      tx
    );
    const draftId: string = confirmation.id;
    await this.audit.log(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: "cash.request.drafted",
        entityType: "CashEntryConfirmation",
        entityId: draftId,
        metadata: {
          workspaceId: actor.workspaceId,
          agentId: actor.agentId,
          requestId: proposal.requestId,
        },
      },
      tx
    );
    return draftId;
  }

  async getDraft(scope: Workspace, id: string, tx?: TransactionContext) {
    const row = await this.confirmations.findEntryConfirmationById(
      scope.tenantId,
      scope.workspaceId,
      id,
      tx
    );
    const payload = requestCandidate.safeParse(row?.candidatePayload);
    if (
      !row ||
      !payload.success ||
      row.status === "EXPIRED" ||
      (row.status === "PENDING" && row.expiresAt <= new Date())
    ) {
      return null;
    }
    return { ...payload.data, pending: row.status === "PENDING" };
  }

  async confirm(
    actor: Actor,
    draftId: string,
    proposal: DraftCashBookkeepingEntry,
    businessDate: string,
    tx: TransactionContext,
    allowPossibleDuplicate: boolean
  ) {
    await this.authorize(actor, true, tx);
    await this.euroRegister(actor, proposal.registerId, tx);
    const stored = await this.getDraft(actor, draftId, tx);
    if (!stored?.pending || stableDigest(stored.proposal) !== stableDigest(proposal)) {
      throw new ConflictException("The cash draft has expired or changed. Reload the request.");
    }
    const result = await this.createEntry.execute(
      CreateCashEntryInputSchema.parse({
        registerId: proposal.registerId,
        type: proposal.movementType,
        source: "COPILOT",
        amountCents: proposal.amountCents,
        description: proposal.description,
        dayKey: businessDate,
        occurredAt: `${businessDate}T12:00:00.000Z`,
        tax: { mode: proposal.taxMode },
        referenceId: proposal.requestId,
        allowPossibleDuplicate,
      }),
      { ...actor, transaction: tx }
    );
    if (!isOk(result)) {
      throw result.error;
    }
    const { id, dayKey, currency, grossAmountCents, netAmountCents, taxAmountCents, taxCode } =
      result.value.entry;
    if (
      !id ||
      !dayKey ||
      !currency ||
      typeof grossAmountCents !== "number" ||
      typeof netAmountCents !== "number" ||
      typeof taxAmountCents !== "number"
    ) {
      throw new ConflictException("The saved cash entry is incomplete.");
    }
    await this.confirmations.markEntryConfirmationConsumed(
      actor.tenantId,
      actor.workspaceId,
      draftId,
      id,
      tx
    );
    return { id, dayKey, currency, grossAmountCents, netAmountCents, taxAmountCents, taxCode };
  }

  private async euroRegister(actor: Actor, id: string, tx: TransactionContext) {
    const register = await this.registers.findRegisterById(
      actor.tenantId,
      actor.workspaceId,
      id,
      tx
    );
    if (!register || register.currency !== "EUR") {
      throw new BadRequestException("Choose a EUR cash register in this workspace");
    }
    return register;
  }
}

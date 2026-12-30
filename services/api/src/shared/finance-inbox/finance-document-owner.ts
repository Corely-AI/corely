import { z } from "zod";
import type { ExtKvPort } from "@corely/data";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import {
  currencyMinorUnitDigits,
  FinanceDocumentFieldsSchema,
  FinanceDocumentRouteSchema,
  FinanceDocumentRoutingResultSchema,
  FinanceDocumentSubmissionResultSchema,
  FinanceDocumentTargetSchema,
  type FinanceDocumentFields,
  type FinanceDocumentRoutingDetails,
  type FinanceDocumentRoutingSource,
  type FinanceDocumentTarget,
} from "@corely/contracts";

export type FinanceRoutingActor = {
  tenantId: string;
  workspaceId: string;
  userId: string;
  tenantAdminRoleId?: string;
  canReviewReceipts: boolean;
  canReadPurchasing: boolean;
  canWritePurchasing: boolean;
  canReadExpenses: boolean;
  canWriteExpenses: boolean;
};

export type FinanceRoutingFields = FinanceDocumentFields & {
  details?: FinanceDocumentRoutingDetails;
};

export type FinanceRoutingRecord = {
  revision: string;
  ownerRevision?: string;
  editable: boolean;
  fields: FinanceDocumentFields;
  canConfirm: boolean;
  claimantUserId?: string | null;
  submittedExpenseId?: string | null;
};

export type FinanceRoutingEvidence = {
  source: { kind: FinanceDocumentRoutingSource; id: string };
  file: { filename: string; mediaType: string; sizeBytes: number; sha256: string };
};

const stateSchema = z.object({
  revision: z.number().int().positive(),
  retiredSource: z.boolean(),
  payer: FinanceDocumentRouteSchema,
  target: FinanceDocumentTargetSchema.nullable(),
  fields: FinanceDocumentFieldsSchema,
  heldSourceRevision: z.string().optional(),
});
const replaySchema = z.object({
  fingerprint: z.string(),
  result: FinanceDocumentRoutingResultSchema,
});
const submissionReplaySchema = replaySchema.extend({
  result: FinanceDocumentSubmissionResultSchema,
});
export type FinanceRoutingState = z.infer<typeof stateSchema>;
type Replay = z.infer<typeof replaySchema>;

const maxRoutingAmount = 2_147_483_647;
const changeScale = (amount: number, difference: number) =>
  difference >= 0 ? amount * 10 ** difference : amount / 10 ** -difference;

export function routingMinorUnits(
  amount: number | null,
  currency: string | null,
  ownerScale: number
) {
  if (!amount || !currency || !/^[A-Z]{3}$/.test(currency)) {
    return null;
  }
  const normalized = changeScale(amount, currencyMinorUnitDigits(currency) - ownerScale);
  return Number.isInteger(normalized) && normalized > 0 && normalized <= maxRoutingAmount
    ? normalized
    : null;
}

export function routingOwnerAmount(amount: number, currency: string, ownerScale: number) {
  const normalized = changeScale(amount, ownerScale - currencyMinorUnitDigits(currency));
  if (!Number.isInteger(normalized) || normalized <= 0 || normalized > maxRoutingAmount) {
    throw new ValidationError(
      "Enter an amount that can be stored at the owner document's precision"
    );
  }
  return normalized;
}

export const emptyRoutingFields: FinanceDocumentFields = {
  merchant: null,
  expenseDate: null,
  amountCents: null,
  currency: null,
  category: null,
  supplierPartyId: null,
};

export const financeRoutingKey = (
  owner: "expenses" | "purchasing",
  actor: Pick<FinanceRoutingActor, "tenantId" | "workspaceId">,
  key: string
) => ({
  tenantId: actor.tenantId,
  moduleId: owner + ".finance-document-routing",
  scope: "workspace:" + actor.workspaceId,
  key,
});

export class FinanceRoutingJournal {
  constructor(
    private readonly kv: ExtKvPort,
    private readonly owner: "expenses" | "purchasing"
  ) {}

  async state(
    actor: Pick<FinanceRoutingActor, "tenantId" | "workspaceId">,
    id: string,
    tx?: TransactionContext
  ) {
    const row = await this.kv.get(financeRoutingKey(this.owner, actor, id), tx);
    return row ? stateSchema.parse(row.value) : null;
  }

  async routedIds(scope: Pick<FinanceRoutingActor, "tenantId" | "workspaceId">, ids: string[]) {
    if (!ids.length) {
      return new Set<string>();
    }
    const { tenantId, moduleId, scope: namespace } = financeRoutingKey(this.owner, scope, "");
    const rows = await this.kv.list({ tenantId, moduleId, scope: namespace, keys: ids });
    return new Set(
      rows.filter(({ value }) => stateSchema.parse(value).target).map(({ key }) => key)
    );
  }

  async replay(actor: FinanceRoutingActor, key: string, tx: TransactionContext) {
    const row = await this.kv.get(financeRoutingKey(this.owner, actor, "replay:" + key), tx);
    return row ? replaySchema.parse(row.value) : null;
  }

  async submissionReplay(actor: FinanceRoutingActor, key: string, tx: TransactionContext) {
    const row = await this.kv.get(financeRoutingKey(this.owner, actor, "submit:" + key), tx);
    return row ? submissionReplaySchema.parse(row.value) : null;
  }

  async saveSubmissionReplay(
    actor: FinanceRoutingActor,
    key: string,
    replay: z.infer<typeof submissionReplaySchema>,
    tx: TransactionContext
  ) {
    await this.kv.set(
      { ...financeRoutingKey(this.owner, actor, "submit:" + key), value: replay },
      tx
    );
  }

  async save(
    actor: FinanceRoutingActor,
    id: string,
    state: FinanceRoutingState,
    key: string,
    replay: Replay,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...financeRoutingKey(this.owner, actor, id), value: state }, tx);
    await this.kv.set(
      { ...financeRoutingKey(this.owner, actor, "replay:" + key), value: replay },
      tx
    );
  }
}

export interface FinanceRoutingSourceOwner {
  journal: FinanceRoutingJournal;
  readSource(
    actor: FinanceRoutingActor,
    id: string,
    tx?: TransactionContext
  ): Promise<FinanceRoutingRecord>;
}

export interface FinanceRoutingTargetOwner {
  canCreate(actor: FinanceRoutingActor, tx?: TransactionContext): Promise<boolean>;
  readTarget(
    actor: FinanceRoutingActor,
    id: string,
    tx?: TransactionContext
  ): Promise<FinanceRoutingRecord | null>;
  create(
    actor: FinanceRoutingActor,
    input: FinanceRoutingFields,
    evidence: FinanceRoutingEvidence,
    tx: TransactionContext
  ): Promise<FinanceDocumentTarget>;
  retire(actor: FinanceRoutingActor, id: string, tx: TransactionContext): Promise<void>;
}

export interface FinanceRoutingSubmitOwner {
  submit(actor: FinanceRoutingActor, id: string, revision: string, key: string): Promise<void>;
}

export interface FinanceRoutingExpenseSubmitOwner {
  submit(
    actor: FinanceRoutingActor,
    id: string,
    revision: string,
    tx: TransactionContext
  ): Promise<void>;
}

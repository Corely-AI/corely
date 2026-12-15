import {
  normalizeBudgetCategory,
  type BudgetDraft,
  type BudgetPublish,
  type BudgetVersion,
} from "@corely/contracts";

export class BudgetPlanError extends Error {
  constructor(
    message: string,
    readonly conflict = false
  ) {
    super(message);
  }
}

type VersionContext = {
  month: string;
  actorId: string;
  recordedAt: string;
  current: BudgetVersion | null;
  published: BudgetVersion | null;
};

function assertCurrentVersion(expectedVersion: number, current: BudgetVersion | null) {
  if (expectedVersion !== (current?.version ?? 0)) {
    throw new BudgetPlanError("This budget changed. Reload it before saving.", true);
  }
}

export function draftBudget(input: BudgetDraft, ctx: VersionContext): BudgetVersion {
  assertCurrentVersion(input.expectedVersion, ctx.current);
  const allocationKeys = new Set<string>();
  const dimensionByCategory = new Map<string, string>();
  for (const allocation of input.allocations) {
    const category = normalizeBudgetCategory(allocation.category);
    const previousDimension = dimensionByCategory.get(category);
    const key = JSON.stringify([
      category,
      allocation.dimension,
      normalizeBudgetCategory(allocation.target ?? ""),
    ]);
    if (
      allocationKeys.has(key) ||
      (previousDimension && previousDimension !== allocation.dimension)
    ) {
      throw new BudgetPlanError("A category must use one allocation dimension and unique targets.");
    }
    allocationKeys.add(key);
    dimensionByCategory.set(category, allocation.dimension);
  }
  return {
    month: ctx.month,
    version: input.expectedVersion + 1,
    status: "draft",
    currency: "EUR",
    allocations: input.allocations,
    actorId: ctx.actorId,
    recordedAt: ctx.recordedAt,
    reason: input.reason,
    effectiveFrom: null,
  };
}

export function publishBudget(input: BudgetPublish, ctx: VersionContext): BudgetVersion {
  assertCurrentVersion(input.expectedVersion, ctx.current);
  if (ctx.current?.status !== "draft") {
    throw new BudgetPlanError("Only a draft budget can be published.", true);
  }
  if (
    !input.effectiveFrom.startsWith(`${ctx.month}-`) ||
    (ctx.published?.effectiveFrom && input.effectiveFrom < ctx.published.effectiveFrom)
  ) {
    throw new BudgetPlanError(
      "The effective date must be in the period and on or after the last publication."
    );
  }
  return {
    ...ctx.current,
    version: input.expectedVersion + 1,
    status: "published",
    actorId: ctx.actorId,
    recordedAt: ctx.recordedAt,
    reason: input.reason,
    effectiveFrom: input.effectiveFrom,
  };
}

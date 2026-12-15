import {
  normalizeBudgetCategory,
  type BudgetUtilization,
  type BudgetVariance,
  type BudgetVersion,
} from "@corely/contracts";

/** Current recorded spend against the publication effective on the comparison date. */
export function calculateBudgetVariance(
  versions: readonly BudgetVersion[],
  utilization: BudgetUtilization,
  comparisonDate: string
): BudgetVariance {
  const version = versions
    .filter(
      (entry) =>
        entry.status === "published" && entry.effectiveFrom && entry.effectiveFrom <= comparisonDate
    )
    .reduce<BudgetVersion | null>(
      (latest, item) => (!latest || item.version > latest.version ? item : latest),
      null
    );
  const plan = version?.effectiveFrom
    ? {
        version: version.version,
        effectiveFrom: version.effectiveFrom,
        plannedCents: version.allocations.reduce((sum, item) => sum + item.amountCents, 0),
        categories: [
          ...new Set(version.allocations.map(({ category }) => normalizeBudgetCategory(category))),
        ],
      }
    : null;
  if (!plan || utilization.status !== "available" || utilization.excluded.length > 0) {
    return { plan, utilization, remainingCents: null, warning: null };
  }
  const used = utilization.committedCents + utilization.actualCents;
  const remainingCents = plan.plannedCents - used;
  const warning =
    remainingCents < 0
      ? "overLimit"
      : plan.plannedCents > 0 && BigInt(used) * 5n >= BigInt(plan.plannedCents) * 4n
        ? "nearLimit"
        : null;
  return { plan, utilization, remainingCents, warning };
}

import type { TimeCorrection, TimeRecord } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { correctionTargetsIn } from "../domain/working-time";
import type { TimeRange, TimeRepositoryPort, TimeScope } from "./ports/time-repository.port";

/**
 * Records in a bounded evaluation window plus records that corrections move into it. Shared by
 * the month views and period evaluation (TIME-03) so both evaluate exactly the same set.
 */
export async function withCorrectionTargets(
  repo: TimeRepositoryPort,
  scope: TimeScope,
  window: TimeRange,
  corrections: TimeCorrection[],
  inWindow: TimeRecord[],
  tx?: TransactionContext
): Promise<TimeRecord[]> {
  const loaded = new Set(inWindow.map((record) => record.id));
  const missing = correctionTargetsIn(corrections, window).filter((id) => !loaded.has(id));
  return [...inWindow, ...(await repo.recordsByIds(scope, missing, tx))];
}

/** One staff member's records for a month window (see `evaluationWindow`). */
export async function staffWindowRecords(
  repo: TimeRepositoryPort,
  scope: TimeScope,
  staffId: string,
  window: TimeRange,
  corrections: TimeCorrection[],
  tx?: TransactionContext
): Promise<TimeRecord[]> {
  const inWindow = await repo.recordsForStaffBetween(scope, staffId, window, tx);
  return (await withCorrectionTargets(repo, scope, window, corrections, inWindow, tx)).filter(
    (record) => record.staffId === staffId
  );
}

import type { FinanceInboxItem } from "@corely/contracts";

export type FinanceInboxPosition = { id: string; createdAt: string };
export type FinanceInboxSourcePage = {
  snapshotAt: Date;
  after?: FinanceInboxPosition;
  take: number;
  recordId?: string;
};
export type FinanceInboxCandidate = {
  position: FinanceInboxPosition;
  item: FinanceInboxItem | null;
};

export function inboxPosition(id: string, createdAt: Date): FinanceInboxPosition {
  return { id, createdAt: createdAt.toISOString() };
}
export class ExpiredFinanceInboxCursor extends Error {}

import type {
  FinanceInboxItem,
  FinanceRegisterDetails,
  FinanceRegisterRecord,
} from "@corely/contracts";

export type FinanceInboxPosition = { id: string; createdAt: string };
export type FinanceInboxSourcePage = {
  snapshotAt: Date;
  after?: FinanceInboxPosition;
  take: number;
  recordId?: string;
  register?: { order: "asc" | "desc" };
};
export type FinanceInboxCandidate = {
  position: FinanceInboxPosition;
  item: FinanceInboxItem | null;
  record?: FinanceRegisterRecord;
};

export function inboxPosition(id: string, createdAt: Date): FinanceInboxPosition {
  return { id, createdAt: createdAt.toISOString() };
}
export class ExpiredFinanceInboxCursor extends Error {}

export function registerDetails(
  receivedAt: Date,
  ownerStatus: string,
  values: Partial<FinanceRegisterDetails>
): FinanceRegisterDetails {
  return {
    reference: null,
    invoiceNumber: null,
    category: null,
    description: null,
    receivedAt: receivedAt.toISOString(),
    invoiceDate: null,
    dueDate: null,
    outstandingMinor: null,
    paymentMethod: null,
    paymentDate: null,
    paymentReference: null,
    submittedBy: null,
    assignedReviewer: null,
    ownerStatus,
    hasDocuments: false,
    hasPaymentHistory: false,
    ...values,
  };
}

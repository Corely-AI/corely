export type VendorBillSpend = {
  id: string;
  billNumber: string | null;
  billDate: string | null;
  currency: string | null;
  amountScale: number | null;
  possibleDuplicateOfBillId: string | null;
  amounts: { payable: number; due: number; paid: number } | null;
  categories: (string | null)[];
  payments: { id: string; date: string; currency: string; amountCents: number | null }[];
};

export type VendorBillSpendSnapshot =
  | { status: "unavailable"; reason: "sourceAccess" | "sourceError" | "sourceLimit" }
  | { status: "available"; observedAt: string; bills: VendorBillSpend[] };

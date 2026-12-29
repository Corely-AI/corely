import type { SheetSource } from "@corely/contracts";

export type RegisterActor = { tenantId: string; workspaceId: string; userId: string };

export type RegisterFacts = {
  identity: string;
  type: "Invoice" | "Receipt" | "Expense claim";
  category: string;
  reference: string;
  received: string;
  minor: number;
  scale: 0 | 2;
  currency: string;
  status: "approved" | "posted" | "paid";
  path: string;
};

export interface RegisterSourceReader {
  readonly kind: SheetSource["kind"];
  read(actor: RegisterActor, id: string): Promise<RegisterFacts | null>;
}

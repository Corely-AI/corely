import { type TransactionContext } from "@corely/kernel";
import { type Expense } from "../../domain/expense.entity";

export interface ExpenseListFilters {
  q?: string;
  merchantName?: string | null;
  category?: string | null;
  status?: string | string[]; // Support single or multi-status
  fromDate?: Date;
  toDate?: Date;
  includeArchived?: boolean;
  includeEmailedReceipts?: boolean;
  sort?: string;
  structuredFilters?: any;
  entityIds?: string[];
}

export interface ExpenseListResult {
  items: Expense[];
  total: number;
  nextCursor?: string | null;
}

export interface ExpenseDraftSnapshot {
  revision: string;
  merchantName: string | null;
  expenseDate: Date;
  totalAmountCents: number;
  currency: string;
  category: string | null;
}

export interface ExpenseRepositoryPort {
  create(expense: Expense, tx?: TransactionContext): Promise<void>;
  update(expense: Expense, tx?: TransactionContext): Promise<void>;
  findById(
    tenantId: string,
    id: string,
    opts?: { includeArchived?: boolean },
    tx?: TransactionContext
  ): Promise<Expense | null>;
  /** Read the active draft's displayed fields and version together, locking in a transaction. */
  getDraftSnapshot(
    tenantId: string,
    id: string,
    tx?: TransactionContext,
    includeRejected?: boolean
  ): Promise<ExpenseDraftSnapshot | null>;
  list(
    tenantId: string,
    filters: ExpenseListFilters,
    pagination: { page: number; pageSize: number; cursor?: string | null },
    tx?: TransactionContext
  ): Promise<ExpenseListResult>;
}

export const EXPENSE_REPOSITORY = "expenses/expense-repository";

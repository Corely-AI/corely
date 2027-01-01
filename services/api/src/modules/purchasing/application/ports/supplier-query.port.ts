import type { PartyDto } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type ListSuppliersResult = {
  suppliers: PartyDto[];
  nextCursor?: string | null;
};

export interface SupplierQueryPort {
  getSupplierById(
    tenantId: string,
    supplierPartyId: string,
    tx?: TransactionContext
  ): Promise<PartyDto | null>;
  listSuppliers(
    tenantId: string,
    params: { search?: string; cursor?: string; pageSize?: number }
  ): Promise<ListSuppliersResult>;
}

export interface SupplierNameQuery {
  getSupplierNames(tenantId: string, ids: string[]): Promise<Map<string, string>>;
}

export const SUPPLIER_QUERY_PORT = "purchasing/supplier-query";

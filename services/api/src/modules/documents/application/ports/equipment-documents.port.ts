import type { EquipmentDocument } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export interface EquipmentDocumentScope {
  tenantId: string;
  workspaceId: string;
  equipmentId: string;
}

/**
 * Private files kept with an Assets equipment record. Callers authorize the equipment first; the
 * scope then confines every read to that equipment's own storage path.
 */
export interface EquipmentDocumentsPort {
  upload(
    scope: EquipmentDocumentScope,
    uploadId: string,
    input: { filename: string; contentType: EquipmentDocument["contentType"]; bytes: Buffer },
    tx: TransactionContext
  ): Promise<EquipmentDocument>;
  /** Drops this upload's objects only when the document was never committed. */
  discardUnregistered(scope: EquipmentDocumentScope, uploadId: string): Promise<void>;
  download(scope: EquipmentDocumentScope, documentId: string): Promise<Buffer | null>;
  /** Archives the document so later downloads find nothing. The stored object is kept. */
  remove(scope: EquipmentDocumentScope, documentId: string, tx: TransactionContext): Promise<void>;
}

export const EQUIPMENT_DOCUMENTS = Symbol("EQUIPMENT_DOCUMENTS");

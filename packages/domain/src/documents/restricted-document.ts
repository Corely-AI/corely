export const SIGN_DOCUMENT_PREFIX = "sign-private-";
export const EXPENSE_RECEIPT_DOCUMENT_PREFIX = "expense-receipt-private-";
export const OPERATIONAL_REQUEST_DOCUMENT_PREFIX = "req-file-";
export const SUPPORT_TICKET_DOCUMENT_PREFIX = "support-file-private-";
export const VENDOR_BILL_DOCUMENT_PREFIX = "vendor-bill-private-";
export const KNOWLEDGE_DOCUMENT_PREFIX = "knowledge-private-";
export const VIETNAMESE_EINVOICE_XML_PREFIX = "vn-einvoice-xml-private-";

export const TASK_CONTEXT_DOCUMENT_PREFIX = "task-context-private-";
export const CRM_NOTE_DOCUMENT_PREFIX = "crm-note-private-";
export const CRM_TABULAR_DOCUMENT_PREFIX = "crm-tabular-private-";
export const EQUIPMENT_DOCUMENT_PREFIX = "equipment-private-";
export const FINANCE_EVIDENCE_DOCUMENT_PREFIX = "finance-evidence-private-";

export const isRestrictedDocumentId = (id: string) =>
  id.startsWith(SIGN_DOCUMENT_PREFIX) ||
  id.startsWith(FINANCE_EVIDENCE_DOCUMENT_PREFIX) ||
  id.startsWith(CRM_NOTE_DOCUMENT_PREFIX) ||
  id.startsWith(CRM_TABULAR_DOCUMENT_PREFIX) ||
  id.startsWith(TASK_CONTEXT_DOCUMENT_PREFIX) ||
  id.startsWith(EQUIPMENT_DOCUMENT_PREFIX) ||
  id.startsWith(VENDOR_BILL_DOCUMENT_PREFIX) ||
  id.startsWith(VIETNAMESE_EINVOICE_XML_PREFIX) ||
  id.startsWith(EXPENSE_RECEIPT_DOCUMENT_PREFIX) ||
  id.startsWith(OPERATIONAL_REQUEST_DOCUMENT_PREFIX) ||
  id.startsWith(SUPPORT_TICKET_DOCUMENT_PREFIX) ||
  id.startsWith(KNOWLEDGE_DOCUMENT_PREFIX);

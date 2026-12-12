import { createHash } from "node:crypto";
import type { TemplateDocumentOwner } from "../application/ports/template-documents.port";
import { SIGN_DOCUMENT_PREFIX } from "./restricted-document";

export function templateDocumentId(owner: TemplateDocumentOwner): string {
  const fingerprint = JSON.stringify([
    owner.tenantId,
    owner.workspaceId,
    owner.templateId,
    owner.sha256,
  ]);
  return SIGN_DOCUMENT_PREFIX + createHash("sha256").update(fingerprint).digest("hex");
}

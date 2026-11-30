import { createHash } from "node:crypto";

export type InvoicePdfIssuance = { number: string; issuedAt: Date };

function invoicePdfIssuanceDigest(invoiceId: string, issuance: InvoicePdfIssuance) {
  return createHash("sha256")
    .update(JSON.stringify([invoiceId, issuance.number, issuance.issuedAt.toISOString()]))
    .digest("hex");
}

export function invoicePdfObjectKey(args: {
  objectKey: string;
  invoiceId: string;
  issuance: InvoicePdfIssuance;
  sha256: string;
}) {
  const parts = args.objectKey.split("/");
  const digest = invoicePdfIssuanceDigest(args.invoiceId, args.issuance);
  // Keep the workspace-scoped invoice.pdf layout so earlier download adapters can read it.
  parts[parts.length - 2] = `${args.invoiceId}~pdf-v1~${digest}~${args.sha256}`;
  return parts.join("/");
}

export function classifyInvoicePdfObjectKey(args: {
  objectKey: string;
  workspaceId: string;
  invoiceId: string;
  issuance: InvoicePdfIssuance;
  sha256: string | null | undefined;
}): "legacy" | "versioned" | "mismatch" {
  const [scope, owner, kind, record, filename] = args.objectKey.split("/").slice(-5);
  if (
    scope !== "tenant" ||
    owner !== args.workspaceId ||
    kind !== "invoices" ||
    filename !== "invoice.pdf"
  ) {
    return "mismatch";
  }
  if (record === args.invoiceId) {
    return "legacy";
  }
  if (
    args.sha256 &&
    /^[a-f0-9]{64}$/.test(args.sha256) &&
    invoicePdfObjectKey({ ...args, sha256: args.sha256 }) === args.objectKey
  ) {
    return "versioned";
  }
  return "mismatch";
}

import type { EnvService } from "@corely/config";
import {
  remoteMcpInvoiceReadScope,
  remoteMcpInvoiceWriteScope,
  remoteMcpTasksScope,
  type RemoteMcpScope,
} from "@corely/contracts";

export const remoteMcpPermission: Record<RemoteMcpScope, string> = {
  [remoteMcpTasksScope]: "tasks.read",
  [remoteMcpInvoiceReadScope]: "sales.invoices.read",
  [remoteMcpInvoiceWriteScope]: "sales.invoices.manage",
};

export function enabledRemoteMcpScopes(env: EnvService): RemoteMcpScope[] {
  const scopes: RemoteMcpScope[] = [remoteMcpTasksScope];
  if (env.getValue("CORELY_MCP_INVOICE_READ_ENABLED")) {
    scopes.push(remoteMcpInvoiceReadScope);
  }
  if (
    env.getValue("CORELY_MCP_INVOICE_WRITE_ENABLED") &&
    env.getValue("CORELY_MCP_INVOICE_APPROVAL_EPOCH")
  ) {
    scopes.push(remoteMcpInvoiceWriteScope);
  }
  return scopes;
}

import type { EnvService } from "@corely/config";
import {
  remoteMcpExpenseReadScope,
  remoteMcpExpenseWriteScope,
  remoteMcpInvoiceReadScope,
  remoteMcpInvoiceWriteScope,
  remoteMcpTasksScope,
  type RemoteMcpScope,
} from "@corely/contracts";

export const remoteMcpPermission: Record<RemoteMcpScope, string> = {
  [remoteMcpTasksScope]: "tasks.read",
  [remoteMcpInvoiceReadScope]: "sales.invoices.read",
  [remoteMcpInvoiceWriteScope]: "sales.invoices.manage",
  [remoteMcpExpenseReadScope]: "expenses.read",
  [remoteMcpExpenseWriteScope]: "expenses.write",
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
  if (env.getValue("CORELY_MCP_EXPENSE_READ_ENABLED")) {
    scopes.push(remoteMcpExpenseReadScope);
  }
  if (
    env.getValue("CORELY_MCP_EXPENSE_WRITE_ENABLED") &&
    env.getValue("CORELY_MCP_EXPENSE_APPROVAL_EPOCH")
  ) {
    scopes.push(remoteMcpExpenseWriteScope);
  }
  return scopes;
}

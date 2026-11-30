import { EnvService } from "@corely/config";
import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { ExpenseMcpUseCase, ExpensesModule } from "../expenses";
import { IdentityModule } from "../identity";
import { InvoicesModule } from "../invoices";
import { InvoiceMcpUseCase } from "../invoices/public";
import { FinanceMcpController } from "./adapters/http/finance-mcp.controller";
import { expenseMcpDomain } from "./adapters/expense-mcp-domain";
import { invoiceMcpDomain } from "./adapters/invoice-mcp-domain";
import { FINANCE_MCP_APPROVAL_LOCK, FINANCE_MCP_DOMAINS } from "./application/finance-mcp-domain";
import { FinanceMcpService } from "./application/finance-mcp.service";
import { FinanceMcpApprovalLock } from "./infrastructure/finance-mcp-approval-lock";

@Module({
  imports: [DataModule, ExpensesModule, IdentityModule, InvoicesModule, KernelModule],
  controllers: [FinanceMcpController],
  providers: [
    FinanceMcpService,
    { provide: FINANCE_MCP_APPROVAL_LOCK, useClass: FinanceMcpApprovalLock },
    {
      provide: FINANCE_MCP_DOMAINS,
      inject: [InvoiceMcpUseCase, ExpenseMcpUseCase, EnvService],
      useFactory: (invoices: InvoiceMcpUseCase, expenses: ExpenseMcpUseCase, env: EnvService) => [
        invoiceMcpDomain(invoices, env),
        expenseMcpDomain(expenses, env),
      ],
    },
  ],
  exports: [FinanceMcpService],
})
export class FinanceMcpModule {}

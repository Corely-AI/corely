import { EnvService } from "@corely/config";
import { CustomFieldValidationError } from "@corely/domain";
import {
  ExpenseMcpDraftCommandSchema,
  ExpenseMcpDraftResultSchema,
  ExpenseMcpLookupInputSchema,
  ExpenseMcpLookupResultSchema,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from "@nestjs/common";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { expensePermissions } from "../expense-receipt-permissions";
import { CreateExpenseUseCase } from "./create-expense.usecase";
import { ListExpensesUseCase } from "./list-expenses.usecase";
import { UpdateExpenseUseCase } from "./update-expense.usecase";

const lookupLimit = 10;

@Injectable()
export class ExpenseMcpUseCase {
  constructor(
    @Inject(GetWorkspacePermissionsUseCase)
    private readonly permissions: Pick<GetWorkspacePermissionsUseCase, "execute">,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">,
    @Inject(ListExpensesUseCase)
    private readonly list: Pick<ListExpensesUseCase, "execute">,
    @Inject(CreateExpenseUseCase)
    private readonly create: Pick<CreateExpenseUseCase, "createMcpDraft">,
    @Inject(UpdateExpenseUseCase)
    private readonly update: Pick<UpdateExpenseUseCase, "previewMcpDraft" | "updateMcpDraft">,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Optional()
    @Inject(EnvService)
    private readonly env?: Pick<EnvService, "WEB_BASE_URL" | "WEB_PORT"> &
      Partial<Pick<EnvService, "getValue">>
  ) {}

  async authorize(action: "read" | "write", ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId || tenantAdminRoleId) {
      throw new ForbiddenException("Expense tool requires workspace membership");
    }
    const scope = { tenantId, workspaceId, userId };
    const { permissions } = await this.permissions.execute(scope, tx);
    if (
      !expensePermissions(permissions)[action] ||
      !(await this.entitlements.isAppEnabled(tenantId, "expenses", tx))
    ) {
      throw new ForbiddenException("Expense tool access denied");
    }
    return scope;
  }

  async lookup(input: unknown, ctx: UseCaseContext) {
    const scope = await this.authorize("read", ctx);
    const parsed = ExpenseMcpLookupInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException("Invalid expense lookup filter");
    }
    const { items } = await this.list.execute(
      {
        ...parsed.data,
        page: 1,
        pageSize: lookupLimit + 1,
        includeArchived: false,
        includeEmailedReceipts: true,
      },
      scope
    );
    return ExpenseMcpLookupResultSchema.parse({
      expenses: items.slice(0, lookupLimit).map((expense) => ({
        id: expense.id,
        expenseDate: expense.issuedAt.toISOString().slice(0, 10),
        status: expense.status,
        currency: expense.currency,
        totalAmountCents: expense.totalCents,
        sourceUrl: this.sourceUrl(expense.id, scope.workspaceId),
      })),
      retrievedAt: this.clock.now().toISOString(),
      truncated: items.length > lookupLimit,
    });
  }

  async previewDraft(
    input: unknown,
    ctx: UseCaseContext
  ): Promise<{ precondition?: string; preview: Record<string, unknown> }> {
    const scope = await this.authorize("write", ctx);
    const command = this.parseCommand(input);
    if (command.operation === "expense.createDraft") {
      return { preview: command.input };
    }

    const { expenseId, ...changes } = command.input;
    const draft = await this.update.previewMcpDraft(expenseId, scope.workspaceId);
    const fields = new Set(["merchantName", ...Object.keys(changes)]);
    if (fields.has("totalAmountCents") || fields.has("currency")) {
      fields.add("totalAmountCents");
      fields.add("currency");
    }
    const current = {
      merchantName: draft.merchantName,
      expenseDate: draft.expenseDate.toISOString().slice(0, 10),
      totalAmountCents: draft.totalAmountCents,
      currency: draft.currency,
      category: draft.category,
    };
    const before = {
      expenseId,
      ...Object.fromEntries(Object.entries(current).filter(([field]) => fields.has(field))),
    };
    return {
      precondition: draft.revision,
      preview: {
        before,
        after: { ...before, ...changes },
      },
    };
  }

  async applyDraft(
    input: unknown,
    ctx: UseCaseContext,
    tx: TransactionContext,
    precondition?: string
  ) {
    const scope = await this.authorize("write", ctx, tx);
    const command = this.parseCommand(input);
    const expense =
      command.operation === "expense.createDraft"
        ? await this.create
            .createMcpDraft(
              {
                merchant: command.input.merchantName,
                issuedAt: new Date(command.input.expenseDate),
                amountCents: command.input.totalAmountCents,
                currency: command.input.currency,
                category: command.input.category,
              },
              scope,
              tx
            )
            .catch((error: unknown) => {
              if (error instanceof CustomFieldValidationError) {
                throw new BadRequestException("This workspace requires additional expense fields");
              }
              throw error;
            })
        : await this.update.updateMcpDraft(
            {
              ...command.input,
              expenseId: command.input.expenseId,
              expenseDate: command.input.expenseDate
                ? new Date(command.input.expenseDate)
                : undefined,
            },
            scope,
            tx,
            precondition
          );
    return ExpenseMcpDraftResultSchema.parse({
      id: expense.id,
      sourceUrl: this.sourceUrl(expense.id, scope.workspaceId),
    });
  }

  private parseCommand(input: unknown) {
    const parsed = ExpenseMcpDraftCommandSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException("Invalid manual expense draft input");
    }
    return parsed.data;
  }

  private sourceUrl(id: string, workspaceId: string) {
    const origin =
      this.env?.getValue?.("CORELY_REMOTE_MCP_BACKOFFICE_ORIGIN") ??
      this.env?.WEB_BASE_URL ??
      `http://localhost:${this.env?.WEB_PORT ?? 8080}`;
    const url = new URL(`/expenses/${encodeURIComponent(id)}`, origin);
    url.searchParams.set("workspaceId", workspaceId);
    return url.href;
  }
}

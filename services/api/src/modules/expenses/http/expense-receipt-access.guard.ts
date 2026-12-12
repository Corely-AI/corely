import {
  ForbiddenException,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { hasAuthorizedPermission } from "../../identity/adapters/http/rbac.guard";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { isEmailedExpense } from "../domain/emailed-expense";

export type ReceiptAccessRequest = ContextAwareRequest & {
  includeEmailedExpenses?: boolean;
  canManageEmailedExpense?: boolean;
};

/**
 * Adds the emailed receipt rules for a request that AuthGuard and RbacGuard already accepted.
 * It does not authenticate, so it must run after them.
 */
@Injectable()
export class ExpenseReceiptAccessGuard implements CanActivate {
  constructor(private readonly authorize: AuthorizeWorkspaceUseCase) {}

  async canActivate(execution: ExecutionContext) {
    const req = execution.switchToHttp().getRequest<ReceiptAccessRequest>();
    const { tenantId, workspaceId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    const read = hasAuthorizedPermission(req, "expenses.read");
    req.includeEmailedExpenses = Boolean(tenantId && workspaceId && userId && read);

    const id = req.params.expenseId;
    if (typeof id !== "string" || !isEmailedExpense(id)) {
      return true;
    }
    if (!tenantId || !workspaceId || !userId || !read) {
      throw new ForbiddenException("Expense receipt access denied");
    }
    const { canManage } = await this.authorize.execute({
      tenantId,
      workspaceId,
      userId,
      tenantAdminRoleId,
    });
    req.canManageEmailedExpense = Boolean(
      canManage && hasAuthorizedPermission(req, "expenses.write")
    );
    if (req.method !== "GET" && !req.canManageEmailedExpense) {
      throw new ForbiddenException("A workspace reviewer must manage submitted receipt expenses");
    }
    return true;
  }
}

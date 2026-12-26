import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import type { z } from "zod";
import { UseCaseError } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { toHttpException } from "../../../shared/http/usecase-error.mapper";
import { expensePermissions } from "../application/expense-receipt-permissions";

/** Resolves the receipt actor for the signed-in member. Shared by the receipt controllers. */
@Injectable()
export class ExpenseReceiptAccess {
  constructor(
    private readonly authorize: AuthorizeWorkspaceUseCase,
    private readonly permissions: GetWorkspacePermissionsUseCase
  ) {}

  async actor(req: ContextAwareRequest) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Select an authorized workspace");
    }
    const { slug, canManage } = await this.authorize.execute({
      tenantId,
      workspaceId,
      userId,
      tenantAdminRoleId,
    });
    const permissions = expensePermissions((await this.permissions.execute(ctx)).permissions);
    if (!permissions.read) {
      throw new ForbiddenException("Expense read permission required");
    }
    return {
      actor: {
        tenantId,
        workspaceId,
        userId,
        canReview: Boolean(canManage),
        canWrite: permissions.write,
      },
      slug,
    };
  }
}

export function parseReceiptBody<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(({ message }) => message));
  }
  return result.data;
}

export async function runReceiptUseCase<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    throw error instanceof UseCaseError ? toHttpException(error) : error;
  }
}

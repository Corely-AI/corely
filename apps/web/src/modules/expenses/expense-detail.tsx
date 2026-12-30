import { useParams } from "react-router-dom";
import { ExpenseDetailPage as SharedExpenseDetailPage } from "@corely/web-features/modules/expenses";
import type { ExpenseSubmissionGuidance } from "@corely/expenses-ui";
import { useOptionalWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { FinanceOriginalLink } from "../finance-inbox/finance-original-link";

const submissionGuidance: ReadonlyMap<string, ExpenseSubmissionGuidance> = new Map();

export function ExpenseDetailPage() {
  const workspaceId = useOptionalWorkspace()?.activeWorkspace?.id;
  const params = useParams();
  const id = params.id ?? params.expenseId;
  return (
    <>
      {workspaceId && id?.startsWith("finance-expense-") && (
        <div className="px-4 pt-4 sm:px-6 lg:px-8 print:hidden">
          <FinanceOriginalLink
            key={workspaceId + ":" + id}
            path={"/finance-inbox/documents/expense/" + encodeURIComponent(id) + "/original"}
            workspaceId={workspaceId}
          />
        </div>
      )}
      <SharedExpenseDetailPage
        workspaceId={workspaceId}
        submissionGuidance={workspaceId ? submissionGuidance.get(workspaceId) : undefined}
      />
    </>
  );
}

import { useMutation } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { ExpenseDetailPage as SharedExpenseDetailPage } from "@corely/web-features/modules/expenses";
import type { ExpenseSubmissionGuidance } from "@corely/expenses-ui";
import { useOptionalWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

const submissionGuidance: ReadonlyMap<string, ExpenseSubmissionGuidance> = new Map();

export function ExpenseDetailPage() {
  const workspaceId = useOptionalWorkspace()?.activeWorkspace?.id;
  const { t } = useTranslation();
  const params = useParams();
  const id = params.id ?? params.expenseId;
  const original = useMutation({
    mutationFn: () =>
      apiClient.request<{ url: string }>(
        "/finance-inbox/documents/expense/" + encodeURIComponent(id ?? "") + "/original",
        { method: "GET" },
        { workspaceId }
      ),
  });
  return (
    <>
      {id?.startsWith("finance-expense-") && (
        <div className="space-y-2 px-4 pt-4 sm:px-6 lg:px-8 print:hidden">
          {original.data ? (
            <Button asChild size="sm" variant="outline">
              <a href={original.data.url} target="_blank" rel="noopener noreferrer">
                {t("financeRouting.openOriginal")}
              </a>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={original.isPending}
              onClick={() => original.mutate()}
            >
              {t("financeRouting.getOriginal")}
            </Button>
          )}
          {original.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("financeRouting.originalFailed")}
            </p>
          )}
        </div>
      )}
      <SharedExpenseDetailPage
        workspaceId={workspaceId}
        submissionGuidance={workspaceId ? submissionGuidance.get(workspaceId) : undefined}
      />
    </>
  );
}

import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";

export function FinanceOriginalLink({ path, workspaceId }: { path: string; workspaceId: string }) {
  const { t } = useTranslation();
  const original = useMutation({
    mutationFn: () => apiClient.request<{ url: string }>(path, { method: "GET" }, { workspaceId }),
  });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {original.data && (
          <Button asChild size="sm" variant="outline">
            <a href={original.data.url} target="_blank" rel="noopener noreferrer">
              {t("financeRouting.openOriginal")}
            </a>
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={original.isPending}
          onClick={() => original.mutate()}
        >
          {t("financeRouting.getOriginal")}
        </Button>
      </div>
      {original.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("financeRouting.originalFailed")}
        </p>
      )}
    </div>
  );
}

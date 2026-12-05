import { Button } from "@corely/ui";
import { useTranslation } from "react-i18next";

export function AccountingPrerequisiteError({
  error,
  deniedMessage,
  retry,
}: {
  error: Error;
  deniedMessage: string;
  retry: () => void;
}) {
  const { t } = useTranslation();
  const denied = "status" in error && (error.status === 401 || error.status === 403);
  return (
    <div className="container space-y-3 py-8">
      <p role="alert">{denied ? deniedMessage : t("accounting.pilot.loadFailed")}</p>
      {!denied && (
        <Button variant="outline" onClick={retry}>
          {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

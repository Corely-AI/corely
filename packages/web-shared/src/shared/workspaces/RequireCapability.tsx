import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import type { WorkspaceCapabilityKey } from "@corely/contracts";
import NotFound from "@corely/web-shared/shared/components/NotFound";
import { PageLoadingSkeleton } from "../components/page-loading-skeleton";
import { useWorkspaceConfig } from "./workspace-config-provider";

interface RequireCapabilityProps {
  capability: WorkspaceCapabilityKey;
  children: React.ReactNode;
}

export const RequireCapability: React.FC<RequireCapabilityProps> = ({ capability, children }) => {
  const { isLoading, hasCapability, error, refresh } = useWorkspaceConfig();
  const { t } = useTranslation();

  if (isLoading) {
    return <PageLoadingSkeleton />;
  }

  if (error) {
    return (
      <div className="p-4 sm:p-6 lg:p-8">
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-danger/40 bg-danger-muted p-6"
        >
          <p className="text-sm">{t("common.error")}</p>
          <Button variant="outline" onClick={() => void refresh()}>
            {t("common.retry")}
          </Button>
        </div>
      </div>
    );
  }

  if (!hasCapability(capability)) {
    return <NotFound />;
  }

  return <>{children}</>;
};

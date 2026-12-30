import type { PropsWithChildren } from "react";
import { ArrowLeft } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import type { FinanceInboxItem } from "@corely/contracts";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export const financeInboxPaths = ["/purchasing/finance-inbox", "/expenses/finance-inbox"] as const;

export function canUploadFinanceDocument(
  pathname: string,
  grants: Parameters<typeof hasPermission>[0]
) {
  const module = pathname.startsWith("/purchasing/") ? "purchasing" : "expenses";
  return hasPermission(grants, `${module}.read`) && hasPermission(grants, `${module}.write`);
}

export function financeInboxRecordPath({ source, id }: Pick<FinanceInboxItem, "source" | "id">) {
  const encoded = encodeURIComponent(id);
  switch (source) {
    case "VENDOR_BILL":
      return `/purchasing/vendor-bills/${encoded}`;
    case "RECEIPT_DRAFT":
      return `/expenses/receipt-inbox?receipt=${encoded}`;
    case "EXPENSE":
      return `/expenses/${encoded}`;
    case "CLAIM":
      return `/expenses/claims/${encoded}`;
  }
}

type Pagination = { workspaceId: string; userId: string; cursors: string[] };
export type FinanceInboxLocationState = {
  financeInbox?: { workspaceId: string; pathname: string; search: string; pagination?: Pagination };
  pagination?: Pagination;
};

export function FinanceInboxRecordRoute({ children }: PropsWithChildren) {
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const location = useLocation();
  const back = (location.state as FinanceInboxLocationState | null)?.financeInbox;
  const target = financeInboxPaths.find((path) => path === back?.pathname);
  return (
    <>
      {back && target && activeWorkspaceId === back.workspaceId && (
        <div className="px-4 pt-4 sm:px-6 lg:px-8 print:hidden">
          <Button asChild size="sm" variant="outline">
            <Link
              to={{ pathname: target, search: back.search }}
              state={{ pagination: back.pagination }}
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t("financeInbox.back")}
            </Link>
          </Button>
        </div>
      )}
      {children}
    </>
  );
}

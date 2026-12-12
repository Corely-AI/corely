import type { ReactNode, MouseEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";
import { Button, LoadingSkeleton } from "@corely/ui";
import type { CrmNavigationTarget, CrmSearchHit } from "@corely/contracts";
import {
  useCrmSearchScope,
  useCrmFavorites,
  useCrmFavoriteMutation,
  useCrmOpenRecord,
  crmTargetKey,
} from "../hooks/use-crm-favorites";
import { ImportError } from "./crm-import-ui";
export function CrmSearchGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { permissions, read } = useCrmSearchScope();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="list" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (!read) {
    return (
      <p role="alert" className="p-6">
        {t("crm.search.denied")}
      </p>
    );
  }
  return <>{children}</>;
}
export function CrmFavoriteButton({
  target,
  title,
}: {
  target: CrmNavigationTarget;
  title: string;
}) {
  const { t } = useTranslation();
  const { read, query } = useCrmFavorites();
  const mutation = useCrmFavoriteMutation();
  const favorite =
    query.data?.items.some((entry) => crmTargetKey(entry.target) === crmTargetKey(target)) ?? false;
  if (!read) {
    return null;
  }
  return (
    <div className="space-y-2">
      <Button
        size="icon"
        className="size-11 shrink-0"
        variant="ghost"
        aria-pressed={favorite}
        aria-label={t(favorite ? "crm.search.removeFavorite" : "crm.search.addFavorite", { title })}
        disabled={query.isPending || query.isError || mutation.isPending}
        onClick={() => mutation.mutate({ action: favorite ? "remove" : "add", target })}
      >
        <Star className={"size-4 " + (favorite ? "fill-current" : "")} aria-hidden="true" />
      </Button>
      {mutation.isError && (
        <p role="alert" className="max-w-60 text-xs text-destructive">
          {t("common.error")}
        </p>
      )}
    </div>
  );
}
export function CrmRecordLink({
  record,
  onUnavailable,
}: {
  record: CrmSearchHit;
  onUnavailable?: () => void;
}) {
  const { t } = useTranslation();
  const open = useCrmOpenRecord();
  const click = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (!open.isPending) {
      open.mutate(record.target, { onError: onUnavailable });
    }
  };
  return (
    <div className="min-w-0 space-y-2">
      <Link
        to={record.href}
        onClick={click}
        title={record.title || t("crm.search.untitled")}
        className="line-clamp-2 [overflow-wrap:anywhere] font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
        aria-disabled={open.isPending}
      >
        {record.title || t("crm.search.untitled")}
      </Link>
      {open.isError && !onUnavailable && (
        <p role="alert" className="text-sm text-destructive">
          {t("crm.search.stale")}
        </p>
      )}
    </div>
  );
}

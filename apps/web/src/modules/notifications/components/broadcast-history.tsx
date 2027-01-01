import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableLoadingSkeleton,
  TableRow,
} from "@corely/ui";
import { corelyLocaleDetails, resolveCorelyLocale } from "@corely/contracts";
import { useNotificationBroadcasts } from "../hooks/use-notification-broadcasts";

const columns = ["message", "audience", "status", "delivered", "sentAt"] as const;

export function BroadcastHistory() {
  const { t, i18n } = useTranslation();
  const history = useNotificationBroadcasts();
  const date = new Intl.DateTimeFormat(
    corelyLocaleDetails[resolveCorelyLocale(i18n.language)].format,
    { dateStyle: "medium", timeStyle: "short" }
  );

  if (!history.isPending && !history.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-destructive">{t("notifications.history.error")}</p>
        <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  if (history.data?.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("notifications.history.empty")}</p>;
  }

  return (
    <>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column} className="whitespace-nowrap">
                  {t(`notifications.history.${column}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.data ? (
              history.data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="min-w-48 break-words font-medium">{item.title}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {t(`notifications.send.audiences.${item.audienceKind}`)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={item.status === "DELIVERED" ? "secondary" : "outline"}>
                      {t(`notifications.history.statuses.${item.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {item.deliveredCount} / {item.recipientCount}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {date.format(new Date(item.sentAt))}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableLoadingSkeleton columns={columns.length} label={t("common.loading")} />
            )}
          </TableBody>
        </Table>
      </div>
      {history.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
        >
          {t(history.isFetchingNextPage ? "common.loading" : "common.loadMore")}
        </Button>
      )}
    </>
  );
}

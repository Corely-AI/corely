import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Mail } from "lucide-react";
import {
  Button,
  EmptyState,
  LoadingSkeleton,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
  TableRow,
} from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError, ImportSelect } from "../components/crm-import-ui";
import { CrmMailShare } from "../components/crm-mail-share";
import { CrmMailRecordTargetSchema } from "@corely/contracts";
import { CrmMailComposer } from "../components/crm-mail-composer";
export default function CrmMailPage() {
  const { key, permissions } = useCrmSearchScope(),
    { t } = useTranslation();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (
    !["crm.mail.read", "crm.mail.send"].some((grant) =>
      hasPermission(permissions.data?.permissions, grant)
    )
  ) {
    return (
      <p role="alert" className="p-6">
        {t("crm.mail.denied")}
      </p>
    );
  }
  return <MailContent key={JSON.stringify(key())} />;
}
function MailContent() {
  const { key, permissions } = useCrmSearchScope(),
    signal = useCrmScopeSignal(),
    { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const location = useLocation();
  const target = CrmMailRecordTargetSchema.safeParse({
    type: params.get("record"),
    id: params.get("recordId"),
  }).data;
  const recipient = location.state?.recipient;
  const replyId = params.get("reply");
  const reply = useQuery({
    queryKey: key("outreach-message", replyId),
    queryFn: ({ signal }) => crmMailApi.outreach(replyId ?? "", signal),
    enabled: !!replyId && !!target,
    meta: { persist: false },
    retry: false,
  });
  const [selected, setSelected] = useState("");

  const boxes = useQuery({
    queryKey: key("mailboxes", "accessible"),
    queryFn: ({ signal }) => crmMailApi.list(false, signal),
    meta: { persist: false },
  });
  const mailbox = replyId
    ? boxes.data?.items.find((row) => row.id === reply.data?.mailboxId)
    : boxes.data?.items.find((row) => row.id === selected) || boxes.data?.items[0];
  const messages = useQuery({
    queryKey: key("mail-messages", mailbox?.id),
    queryFn: ({ signal }) => crmMailApi.messages(mailbox!.id, signal),
    enabled: !!mailbox?.canRead,
    meta: { persist: false },
  });
  const sync = useMutation({
    mutationFn: () => crmMailApi.sync(mailbox!.id, signal()),
    onSuccess: () => messages.refetch(),
  });
  const settings = hasPermission(permissions.data?.permissions, "crm.mailboxes.manage") ? (
    <Button asChild variant="outline">
      <Link to="/crm/settings/email">{t("crm.emailSettings.title")}</Link>
    </Button>
  ) : undefined;
  return (
    <CrudListPageLayout
      title={t("crm.mail.title")}
      subtitle={t("crm.mail.privateHelp")}
      primaryAction={settings}
    >
      <div className="space-y-6 p-4 sm:p-6">
        {boxes.isPending || (replyId && target && reply.isPending) ? (
          <LoadingSkeleton variant="list" label={t("common.loading")} />
        ) : boxes.isError ? (
          <ImportError error={boxes.error} retry={() => void boxes.refetch()} />
        ) : reply.isError ? (
          <ImportError error={reply.error} retry={() => void reply.refetch()} />
        ) : replyId && (!reply.data?.replySubject || !mailbox?.canSend) ? (
          <p role="alert">{t("crm.outreach.replyUnavailable")}</p>
        ) : !mailbox ? (
          <EmptyState
            icon={Mail}
            title={t("crm.mail.empty")}
            description={t("crm.mail.emptyHelp")}
            action={settings}
          />
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <ImportSelect
                  id="mailbox-choice"
                  label={t("crm.mail.mailbox")}
                  value={mailbox.id}
                  onChange={setSelected}
                  disabled={!!replyId}
                  options={boxes.data!.items.map((row) => ({ value: row.id, label: row.address }))}
                />
              </div>
              {mailbox.canRead && mailbox.readsInbox && (
                <Button variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>
                  {t("crm.mail.sync")}
                </Button>
              )}
            </div>
            {sync.isError && <ImportError error={sync.error} />}
            {mailbox.canRead &&
              (messages.isPending ? (
                <LoadingSkeleton variant="list" label={t("common.loading")} />
              ) : messages.isError ? (
                <ImportError error={messages.error} retry={() => void messages.refetch()} />
              ) : !messages.data?.items.length ? (
                <EmptyState
                  icon={Mail}
                  title={t("crm.mail.noMessages")}
                  description={t(
                    mailbox.readsInbox ? "crm.mail.noMessagesHelp" : "crm.mail.outgoingHelp"
                  )}
                />
              ) : (
                <div className="space-y-3">
                  <Table className="table-fixed">
                    <caption className="sr-only">{t("crm.mail.title")}</caption>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t("crm.mail.subject")}</TableHead>
                        <TableHead className="hidden sm:table-cell">
                          {t("crm.mail.participants")}
                        </TableHead>
                        <TableHead className="w-24 sm:w-40">{t("crm.mail.date")}</TableHead>
                        <TableHead className="w-16">
                          <span className="sr-only">{t("common.actions")}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {messages.data.items.map((message) => (
                        <TableRow key={message.id}>
                          <TableCell className="break-words">
                            <span className="font-medium">
                              {message.subject || t("crm.mail.noSubject")}
                            </span>
                            <p className="text-xs text-muted-foreground">
                              {t("crm.mail.direction." + message.direction)}
                            </p>
                            <p className="text-xs text-muted-foreground sm:hidden break-all">
                              {message.direction === "INBOUND"
                                ? message.from?.email
                                : message.to.map((row) => row.email).join(", ")}
                            </p>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell break-all">
                            {message.direction === "INBOUND"
                              ? message.from?.email
                              : message.to.map((row) => row.email).join(", ")}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
                              new Date(message.receivedAt || message.sentAt || message.createdAt)
                            )}
                          </TableCell>
                          <TableCell>
                            {hasPermission(
                              permissions.data?.permissions,
                              "crm.activities.manage"
                            ) && <CrmMailShare message={message} />}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {messages.data.hasMore && (
                    <p className="text-xs text-muted-foreground">{t("crm.mail.messageLimit")}</p>
                  )}
                </div>
              ))}
            {target && (
              <div className="space-y-1 text-sm text-muted-foreground">
                <p>{t("crm.outreach.recordHelp")}</p>
                <p>
                  {t(
                    mailbox.providerKind === "resend"
                      ? "crm.outreach.resendInbound"
                      : mailbox.readsInbox
                        ? "crm.outreach.syncReplies"
                        : "crm.outreach.sendOnlyReplies"
                  )}
                </p>
              </div>
            )}
            {mailbox.canSend && (
              <CrmMailComposer
                key={JSON.stringify([mailbox.id, target, replyId])}
                target={target}
                recipient={
                  replyId
                    ? reply.data?.from?.email
                    : typeof recipient === "string"
                      ? recipient
                      : undefined
                }
                replyActivityId={replyId ?? undefined}
                replySubject={reply.data?.replySubject}
                mailboxId={mailbox.id}
                onRecorded={() => {
                  void messages.refetch();
                }}
              />
            )}
          </>
        )}
      </div>
    </CrudListPageLayout>
  );
}

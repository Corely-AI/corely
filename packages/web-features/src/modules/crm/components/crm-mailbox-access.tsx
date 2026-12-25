import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Checkbox,
  Label,
  Textarea,
  Input,
  LoadingSkeleton,
} from "@corely/ui";
import type { CrmMailboxPolicyView, IntegrationConnectionDto } from "@corely/contracts";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError, ImportSelect, useImportRequestKey } from "./crm-import-ui";

export function CrmMailboxAccess({
  connection,
  address,
}: {
  connection: IntegrationConnectionDto | null;
  address: string;
}) {
  const { t } = useTranslation(),
    { key } = useCrmSearchScope(),
    signal = useCrmScopeSignal();
  const { activeWorkspaceId } = useWorkspace();
  const [selected, setSelected] = useState("");
  const client = useQueryClient();
  const listKey = key("mailboxes", "manage");
  const list = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => crmMailApi.list(true, signal),
    meta: { persist: false },
  });
  const create = useMutation({
    mutationFn: () =>
      crmMailApi.create(
        {
          workspaceId: activeWorkspaceId!,
          integrationConnectionId: connection!.id,
          address: address.trim(),
        },
        signal()
      ),
    onSuccess: async (result) => {
      setSelected(result.mailbox.id);
      await client.invalidateQueries({ queryKey: listKey });
    },
  });
  const id = selected || list.data?.items[0]?.id || "";
  const mailbox = list.data?.items.find((row) => row.id === id);
  const policy = useQuery({
    queryKey: key("mail-policy", id),
    queryFn: ({ signal }) => crmMailApi.policy(id, signal),
    enabled: !!id,
    meta: { persist: false },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("crm.mail.accessTitle")}</CardTitle>
        <CardDescription>{t("crm.mail.accessHelp")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {(list.isPending || (id && policy.isPending)) && (
          <LoadingSkeleton variant="detail" label={t("common.loading")} />
        )}
        {list.isError && <ImportError error={list.error} retry={() => void list.refetch()} />}
        {create.isError && <ImportError error={create.error} />}
        {list.data?.items.length ? (
          <ImportSelect
            id="mailbox"
            label={t("crm.mail.mailbox")}
            value={id}
            onChange={setSelected}
            options={list.data.items.map((row) => ({ value: row.id, label: row.address }))}
          />
        ) : null}
        {!list.isPending &&
          !list.isError &&
          !list.data?.items.some(
            (row) =>
              row.integrationConnectionId === connection?.id &&
              row.address.toLowerCase() === address.trim().toLowerCase()
          ) && (
            <Button
              variant="outline"
              disabled={!connection || !address.trim() || create.isPending}
              onClick={() => create.mutate()}
            >
              {t("crm.mail.addMailbox")}
            </Button>
          )}
        {list.data?.hasMore && (
          <p className="text-sm text-muted-foreground">{t("crm.mail.listLimit")}</p>
        )}
        {policy.isError && <ImportError error={policy.error} retry={() => void policy.refetch()} />}
        {policy.data && (
          <PolicyForm
            key={id + ":" + policy.data.version + ":" + policy.data.connectionVersion}
            policy={policy.data}
            // Resend mailboxes can receive through its webhook; a send-only Gmail account cannot.
            receives={!mailbox || mailbox.readsInbox || mailbox.providerKind === "resend"}
          />
        )}
        <Button asChild variant="outline">
          <Link to="/crm/mail">{t("crm.mail.openMailbox")}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
function PolicyForm({ policy, receives }: { policy: CrmMailboxPolicyView; receives: boolean }) {
  const { t } = useTranslation(),
    { user } = useAuth(),
    { activeWorkspaceId } = useWorkspace();
  const { key } = useCrmSearchScope(),
    signal = useCrmScopeSignal(),
    client = useQueryClient(),
    requests = useImportRequestKey();
  const [enabled, setEnabled] = useState(policy.enabled),
    [sharing, setSharing] = useState(policy.allowRecordSharing);
  const [readers, setReaders] = useState(
    policy.version === 0 ? [user!.userId] : policy.readerUserIds
  );
  const [senders, setSenders] = useState(
    policy.version === 0 ? [user!.userId] : policy.senderUserIds
  );
  const [blocked, setBlocked] = useState(policy.blockedRecipients.join("\n"));
  const [since, setSince] = useState(policy.syncSince?.slice(0, 10) || "");
  const [confirmed, setConfirmed] = useState(false);
  const members = useQuery({
    queryKey: key("mail-members"),
    queryFn: () => workspacesApi.listMembers(activeWorkspaceId!),
    meta: { persist: false },
  });
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        enabled,
        readerUserIds: readers,
        senderUserIds: senders,
        allowRecordSharing: sharing,
        blockedRecipients: blocked.split(/[\s,;]+/).filter(Boolean),
        syncSince: since ? new Date(since + "T00:00:00Z").toISOString() : null,
      };
      return crmMailApi.configure(
        policy.mailboxId,
        {
          ...fields,
          expectedVersion: policy.version,
          connectionVersion: policy.connectionVersion,
          confirmed: true,
          idempotencyKey: requests.get(JSON.stringify(fields)),
        },
        signal()
      );
    },
    onSuccess: async () => {
      requests.clear();
      await client.invalidateQueries({ queryKey: key("mail-policy", policy.mailboxId) });
    },
  });
  const toggle = (ids: string[], id: string, checked: boolean) =>
    checked ? [...ids, id] : ids.filter((value) => value !== id);
  return (
    <div className="space-y-4">
      <p role="status" className="rounded-lg border bg-muted p-3 text-sm">
        {t(
          policy.requiresReapproval
            ? "crm.mail.reapproval"
            : policy.enabled
              ? "crm.mail.accessEnabled"
              : "crm.mail.accessPaused"
        )}
      </p>
      <MailCheck label={t("crm.mail.enable")} checked={enabled} onChange={setEnabled} />
      {members.isError && (
        <ImportError error={members.error} retry={() => void members.refetch()} />
      )}
      {members.isPending ? (
        <LoadingSkeleton variant="detail" label={t("common.loading")} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {(["read", "send"] as const).map((mode) => (
            <fieldset key={mode} className="min-w-0 rounded-lg border p-3 space-y-2">
              <legend className="px-1 text-sm font-medium">
                {t("crm.mail." + mode + "Access")}
              </legend>
              {members.data?.members
                .filter((member) => member.status === "ACTIVE")
                .map((member) => (
                  <MailCheck
                    key={member.userId}
                    label={member.name || member.email || t("crm.mail.member")}
                    checked={(mode === "read" ? readers : senders).includes(member.userId)}
                    onChange={(checked) =>
                      mode === "read"
                        ? setReaders(toggle(readers, member.userId, checked))
                        : setSenders(toggle(senders, member.userId, checked))
                    }
                  />
                ))}
            </fieldset>
          ))}
        </div>
      )}
      <MailCheck label={t("crm.mail.allowSharing")} checked={sharing} onChange={setSharing} />
      <div className="space-y-2">
        <Label htmlFor="blocked-recipients">{t("crm.mail.blocked")}</Label>
        <Textarea
          id="blocked-recipients"
          value={blocked}
          onChange={(event) => setBlocked(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">{t("crm.mail.blockedHelp")}</p>
      </div>
      {receives && (
        <div className="space-y-2">
          <Label htmlFor="sync-since">{t("crm.mail.syncSince")}</Label>
          <Input
            id="sync-since"
            className="[color-scheme:light] dark:[color-scheme:dark]"
            type="date"
            value={since}
            onChange={(event) => setSince(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t("crm.mail.syncSinceHelp")}</p>
        </div>
      )}
      <MailCheck label={t("crm.mail.consent")} checked={confirmed} onChange={setConfirmed} />
      {save.isError && <ImportError error={save.error} />}
      <Button
        variant="accent"
        disabled={!confirmed || save.isPending || members.isPending || members.isError}
        onClick={() => save.mutate()}
      >
        {t("crm.mail.saveAccess")}
      </Button>
    </div>
  );
}
export function MailCheck({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 break-words text-sm">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      {label}
    </label>
  );
}

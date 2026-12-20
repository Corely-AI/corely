import { useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Input, Label, LoadingSkeleton, Textarea } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { crmMailBatchesApi } from "@corely/web-shared/lib/crm-mail-batches-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { CrmAudienceGuard } from "../components/crm-audience-ui";
import { CrmMergeFieldHelper, insertAtSelection } from "../components/crm-merge-field-helper";
import { CrmSelect } from "../components/crm-select";
import { ImportError } from "../components/crm-import-ui";

type MessageField = "subject" | "text" | "html";

export default function CrmMailBatchNewPage() {
  return (
    <CrmAudienceGuard allow={(audience) => audience.canBatch} denied="crm.mailBatches.denied">
      <BatchComposer />
    </CrmAudienceGuard>
  );
}

function BatchComposer() {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const { key } = useCrmAudience();
  const requestKey = useRequestKey();
  const [mailboxId, setMailboxId] = useState("");
  const [segmentId, setSegmentId] = useState(params.get("segmentId") ?? "");
  const [message, setMessage] = useState<Record<MessageField, string>>({
    subject: "",
    text: "",
    html: "",
  });
  const [rate, setRate] = useState("30");
  const [target, setTarget] = useState<MessageField>("text");
  const fields = useRef<Partial<Record<MessageField, HTMLInputElement | HTMLTextAreaElement>>>({});
  const mailboxes = useQuery({
    queryKey: key("mailboxes", "accessible"),
    queryFn: ({ signal }) => crmMailApi.list(false, signal),
    meta: { persist: false },
  });
  const segments = useQuery({
    queryKey: key("segments"),
    queryFn: crmAudienceApi.segments,
    meta: { persist: false },
  });
  const senders = mailboxes.data?.items.filter((mailbox) => mailbox.canSend) ?? [];
  const sender = senders.some((mailbox) => mailbox.id === mailboxId)
    ? mailboxId
    : (senders[0]?.id ?? "");
  const ratePerMinute = Number(rate);
  const ready =
    !!sender &&
    !!segmentId &&
    !!message.subject.trim() &&
    !/[\r\n]/.test(message.subject) &&
    !!(message.text.trim() || message.html.trim()) &&
    Number.isInteger(ratePerMinute) &&
    ratePerMinute >= 1 &&
    ratePerMinute <= 120;
  const create = useMutation({
    mutationFn: () => {
      const input = {
        mailboxId: sender,
        segmentId,
        subject: message.subject.trim(),
        ...(message.text.trim() ? { text: message.text } : {}),
        ...(message.html.trim() ? { html: message.html } : {}),
        ratePerMinute,
      };
      return crmMailBatchesApi.create({
        ...input,
        idempotencyKey: requestKey.get(JSON.stringify(input)),
      });
    },
    onSuccess: async (batch) => {
      requestKey.reset();
      await client.invalidateQueries({ queryKey: key("mail-batches") });
      navigate("/crm/mail-batches/" + encodeURIComponent(batch.id));
    },
  });
  const insert = (token: string) => {
    const element = fields.current[target];
    const next = insertAtSelection(
      message[target],
      token,
      element?.selectionStart ?? undefined,
      element?.selectionEnd ?? undefined
    );
    setMessage({ ...message, [target]: next.value });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  };
  const bind = (field: MessageField) => ({
    id: id + "-" + field,
    value: message[field],
    ref: (element: HTMLInputElement | HTMLTextAreaElement | null) => {
      fields.current[field] = element ?? undefined;
    },
    onFocus: () => setTarget(field),
    onChange: (event: { target: { value: string } }) =>
      setMessage((current) => ({ ...current, [field]: event.target.value })),
  });
  const loading = mailboxes.isPending || segments.isPending;
  return (
    <PageLayout>
      <PageHeader
        title={t("crm.mailBatches.new")}
        subtitle={t("crm.mailBatches.newHelp")}
        back={{ to: "/crm/mail-batches", label: t("crm.mailBatches.title") }}
      />
      {loading ? (
        <LoadingSkeleton variant="detail" label={t("common.loading")} />
      ) : mailboxes.isError || segments.isError ? (
        <ImportError
          error={mailboxes.error ?? segments.error}
          retry={() => {
            void mailboxes.refetch();
            void segments.refetch();
          }}
        />
      ) : (
        <form
          className="max-w-3xl space-y-5 rounded-lg border bg-card p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !create.isPending) {
              create.mutate();
            }
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={id + "-mailbox"}>{t("crm.mailBatches.mailbox")}</Label>
              {senders.length ? (
                <CrmSelect
                  id={id + "-mailbox"}
                  className="w-full"
                  value={sender}
                  onValueChange={setMailboxId}
                  options={senders.map((mailbox) => ({
                    value: mailbox.id,
                    label: mailbox.displayName
                      ? `${mailbox.displayName} <${mailbox.address}>`
                      : mailbox.address,
                  }))}
                />
              ) : (
                <p role="alert" className="text-sm">
                  {t("crm.mailBatches.noMailbox")}
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={id + "-segment"}>{t("crm.mailBatches.segment")}</Label>
              {segments.data?.items.length ? (
                <CrmSelect
                  id={id + "-segment"}
                  className="w-full"
                  value={segmentId}
                  placeholder={t("common.select")}
                  onValueChange={setSegmentId}
                  options={segments.data.items.map((segment) => ({
                    value: segment.id,
                    label: t("crm.mailBatches.segmentOption", {
                      name: segment.name,
                      count: segment.count,
                    }),
                  }))}
                />
              ) : (
                <p className="text-sm">
                  {t("crm.mailBatches.noSegment")}{" "}
                  <Link className="underline" to="/crm/contacts">
                    {t("crm.segments.new")}
                  </Link>
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-subject"}>{t("common.subject")}</Label>
            <Input {...bind("subject")} maxLength={300} required />
          </div>
          <CrmMergeFieldHelper target={t("crm.mailBatches.fields." + target)} onInsert={insert} />
          <div className="space-y-2">
            <Label htmlFor={id + "-text"}>{t("crm.mailBatches.fields.text")}</Label>
            <Textarea {...bind("text")} rows={8} maxLength={32768} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-html"}>
              {t("crm.mailBatches.fields.html")} ({t("common.optional")})
            </Label>
            <Textarea {...bind("html")} rows={6} maxLength={65536} className="font-mono text-sm" />
            <p className="text-xs text-muted-foreground">{t("crm.mailBatches.bodyHelp")}</p>
          </div>
          <div className="space-y-2 sm:max-w-xs">
            <Label htmlFor={id + "-rate"}>{t("crm.mailBatches.rate")}</Label>
            <Input
              id={id + "-rate"}
              type="number"
              min={1}
              max={120}
              step={1}
              value={rate}
              onChange={(event) => setRate(event.target.value)}
            />
          </div>
          {create.isError && <ImportError error={create.error} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!ready || create.isPending}>
              {t(create.isPending ? "common.saving" : "crm.mailBatches.createDraft")}
            </Button>
            <Button asChild variant="outline">
              <Link to="/crm/mail-batches">{t("common.cancel")}</Link>
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("crm.mailBatches.draftHelp")}</p>
        </form>
      )}
    </PageLayout>
  );
}

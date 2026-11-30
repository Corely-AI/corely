import React, { useEffect, useId, useRef, useState } from "react";
import { FormProvider, useForm, useWatch } from "react-hook-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  LoadingSkeleton,
  Skeleton,
} from "@corely/ui";
import type { InvoiceAppointmentDraft, InvoiceAppointmentSource } from "@corely/contracts";
import { formatMoney } from "@corely/web-shared/shared/lib/formatters";
import { useOptionalWorkspaceSession } from "@corely/web-shared/session/workspace-session-context";
import {
  useInvoiceDraftGuard,
  useInvoiceKeys,
  useInvoiceNavigate,
  useInvoicesApi,
} from "../invoice-runtime";
import type { InvoiceFormData } from "../schemas/invoice-form.schema";
import { invoiceActionError } from "../utils/invoice-action-error";
import { CustomerSelection } from "./invoice-form/CustomerSelection";
import { timeSelectClass } from "./invoice-time-forms";

function netCents(value: string) {
  const decimal = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!decimal) {
    return 0;
  }
  const cents = Number(decimal[1]) * 100 + Number((decimal[2] ?? "").padEnd(2, "0"));
  return cents <= 10_000_000 ? cents : 0;
}

export function InvoiceAppointmentDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = t("common.locale");
  const api = useInvoicesApi();
  const keys = useInvoiceKeys("invoice-appointment-sources");
  const sourceField = useId();
  const [day, setDay] = useState(() => new Intl.DateTimeFormat("sv-SE").format(new Date()));
  const [selection, setSelection] = useState("");
  const list = useQuery({
    queryKey: keys.detail(day),
    queryFn: () => api.getAppointmentSources(day),
    enabled: Boolean(day),
    retry: false,
  });
  const source = list.data?.sources.find((item) => item.id === selection && !item.alreadyBilled);
  const [isSaving, setSaving] = useState(false);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSaving) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("invoiceAppointment.title")}</DialogTitle>
          <DialogDescription>{t("invoiceAppointment.help")}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <label className="grid gap-2 text-sm font-medium">
            {t("invoiceAppointment.date")}
            <Input
              type="date"
              value={day}
              disabled={isSaving}
              onChange={(event) => {
                setDay(event.target.value);
                setSelection("");
              }}
            />
          </label>
          <div className="grid min-w-0 gap-2 text-sm font-medium">
            <label htmlFor={sourceField}>{t("invoiceAppointment.source")}</label>
            {day && list.isPending ? (
              <LoadingSkeleton label={t("common.loading")}>
                <Skeleton className="h-10 w-full" />
              </LoadingSkeleton>
            ) : (
              <select
                id={sourceField}
                className={timeSelectClass}
                value={selection}
                disabled={isSaving || !list.data?.sources.length}
                onChange={(event) => setSelection(event.target.value)}
              >
                <option value="">{t("invoiceAppointment.choose")}</option>
                {list.data?.sources.map((item) => (
                  <option key={item.id} value={item.id} disabled={item.alreadyBilled}>
                    {item.reference} · {item.serviceName}
                    {item.alreadyBilled ? ` · ${t("invoiceAppointment.alreadyBilled")}` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {list.isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {t("invoiceAppointment.loadError")}
            <Button size="sm" variant="outline" onClick={() => void list.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        )}
        {list.data && !list.data.available && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("invoiceAppointment.unavailable")}
          </p>
        )}
        {list.data?.available && !list.data.sources.length && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("invoiceAppointment.empty")}
          </p>
        )}

        {source ? (
          <AppointmentDraftFields
            key={`${source.id}:${source.version}`}
            source={source}
            language={i18n.resolvedLanguage ?? i18n.language}
            locale={locale}
            onClose={onClose}
            onSaving={setSaving}
            onRefresh={() => void list.refetch()}
          />
        ) : (
          <DialogFooter>
            <Button onClick={onClose} variant="outline">
              {t("common.cancel")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AppointmentDraftFields({
  source,
  locale,
  language,
  onClose,
  onSaving,
  onRefresh,
}: {
  source: InvoiceAppointmentSource;
  locale: string;
  language: string;
  onClose: () => void;
  onSaving: (pending: boolean) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const api = useInvoicesApi();
  const keys = useInvoiceKeys();
  const sourceKeys = useInvoiceKeys("invoice-appointment-sources");
  const cache = useQueryClient();
  const navigate = useInvoiceNavigate();
  const recipient = useForm<InvoiceFormData>();
  const customerPartyId = useWatch({ control: recipient.control, name: "customerPartyId" });
  const [description, setDescription] = useState(() => source.serviceName.trim().slice(0, 200));
  const [amount, setAmount] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [destination, setDestination] = useState<string>();
  const pendingWrites = useOptionalWorkspaceSession()?.pendingWrites ?? 0;
  const request = useRef<{ fingerprint: string; key: string }>();
  const create = useMutation({
    mutationFn: (input: InvoiceAppointmentDraft) => {
      const fingerprint = JSON.stringify(input);
      if (request.current?.fingerprint !== fingerprint) {
        request.current = { fingerprint, key: crypto.randomUUID() };
      }
      return api.draftFromAppointment(source.id, input, request.current.key);
    },
    onMutate: () => onSaving(true),
    onSuccess: ({ invoiceId }) => {
      void cache.invalidateQueries({ queryKey: keys.all() });
      void cache.invalidateQueries({ queryKey: sourceKeys.all(), refetchType: "none" });
      setDestination(`/invoices/${encodeURIComponent(invoiceId)}`);
    },
    onSettled: () => onSaving(false),
  });
  useInvoiceDraftGuard("invoice-appointment", !destination && Boolean(customerPartyId || amount));
  useEffect(() => {
    if (destination && !create.isPending && pendingWrites === 0) {
      // Let the focused workspace router settle its write and draft guards.
      const navigation = window.setTimeout(() => navigate(destination));
      return () => window.clearTimeout(navigation);
    }
  }, [create.isPending, destination, navigate, pendingWrites]);
  const suggestion = useMutation({
    mutationFn: () =>
      api.suggestAppointmentDescription(source.id, {
        version: source.version,
        language: language.startsWith("de") ? "de" : language.startsWith("vi") ? "vi" : "en",
      }),
  });
  const proposal =
    suggestion.data?.status === "suggested" &&
    suggestion.data.source.id === source.id &&
    suggestion.data.source.version === source.version
      ? suggestion.data.description
      : null;
  const cents = netCents(amount);
  const start = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: source.timezone,
  }).format(new Date(source.startAt));

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
        <p className="font-medium">
          {source.serviceName} · {source.reference}
        </p>
        <p className="text-muted-foreground">
          {start} · {source.timezone} · {source.customerName}
        </p>
        <p className="text-muted-foreground">
          {t("invoiceAppointment.bookedPrice", {
            value: formatMoney(source.bookedPriceCents, locale, source.currency),
          })}
        </p>
      </div>
      <fieldset disabled={create.isPending} className="min-w-0">
        <FormProvider {...recipient}>
          <CustomerSelection showSummary={false} />
        </FormProvider>
      </fieldset>

      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!create.isPending && customerPartyId && confirmed && cents && description.trim()) {
            create.mutate({
              customerPartyId,
              confirmedBillable: true,
              version: source.version,
              description: description.trim(),
              netAmountCents: cents,
            });
          }
        }}
      >
        <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto]">
          <label className="grid min-w-0 flex-1 gap-2 text-sm font-medium">
            {t("invoices.description")}
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={200}
              required
              disabled={create.isPending}
            />
          </label>
          <Button
            variant="outline"
            type="button"
            className="justify-self-start"
            onClick={() => suggestion.mutate()}
            disabled={suggestion.isPending || create.isPending}
          >
            {suggestion.isPending ? t("common.loading") : t("invoiceAppointment.suggest")}
          </Button>
        </div>
        {proposal && (
          <div className="space-y-2 rounded-md border border-border p-3 text-sm">
            <p className="text-muted-foreground">
              {t("invoiceAppointment.proposal", { reference: source.reference })}
            </p>
            <p className="break-words">{proposal}</p>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={create.isPending}
              onClick={() => {
                setDescription(proposal);
                suggestion.reset();
              }}
            >
              {t("invoiceAppointment.useSuggestion")}
            </Button>
          </div>
        )}
        {(suggestion.isError || suggestion.data?.status === "unavailable") && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("invoiceAppointment.aiUnavailable")}
          </p>
        )}
        <label className="grid gap-2 text-sm font-medium">
          {t("invoiceAppointment.netCharge", { currency: source.currency })}
          <Input
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setConfirmed(false);
            }}
            inputMode="decimal"
            placeholder="0.00"
            required
            disabled={create.isPending}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            required
            disabled={create.isPending}
            className="mt-1 size-4"
          />
          {t("invoiceAppointment.confirm")}
        </label>
        {create.isError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {invoiceActionError(create.error, t("invoiceAppointment.createError"))}
            <Button size="sm" variant="outline" type="button" onClick={onRefresh}>
              {t("invoiceAppointment.refresh")}
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onClose} disabled={create.isPending}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="accent"
            disabled={
              create.isPending ||
              Boolean(destination) ||
              !customerPartyId ||
              !confirmed ||
              !cents ||
              !description.trim()
            }
          >
            {create.isPending ? t("common.loading") : t("invoiceAppointment.save")}
          </Button>
        </DialogFooter>
      </form>
    </div>
  );
}

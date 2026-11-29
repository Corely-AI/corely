import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, Input, LoadingSkeleton, Skeleton } from "@corely/ui";
import { useOptionalWorkspaceSession } from "@corely/web-shared/session/workspace-session-context";
import {
  InvoiceTimeMonthSchema,
  type InvoiceTimeCommand,
  type InvoiceTimeEntry,
} from "@corely/contracts";
import { TimerDisplay, timeProject } from "../components/invoice-time-controls";
import {
  InvoiceTimeEntryForm,
  InvoiceTimeProjectForm,
  TimeProjectPicker,
  timeSelectClass,
} from "../components/invoice-time-forms";
import { useInvoiceTime, useInvoiceTimeCommand } from "../hooks/use-invoice-time";
import { useInvoiceNavigate } from "../invoice-runtime";

const durationLabel = (seconds: number) => {
  const whole = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return whole.map((value) => String(value).padStart(2, "0")).join(":");
};

type OpenForm = { kind: "project" } | { kind: "entry"; entry?: InvoiceTimeEntry };

export default function InvoiceTimePage() {
  const { t, i18n } = useTranslation();
  const navigate = useInvoiceNavigate();
  const [params, setParams] = useSearchParams();
  const requestedMonth = InvoiceTimeMonthSchema.safeParse(params.get("month"));
  const sourceInvoiceId = params.get("invoiceId");
  const query = useInvoiceTime(requestedMonth.success ? requestedMonth.data : undefined);
  const mutation = useInvoiceTimeCommand();
  const pendingWrites = useOptionalWorkspaceSession()?.pendingWrites ?? 0;
  const [destination, setDestination] = useState<string>();
  const [projectId, setProjectId] = useState("");
  const [billingGroup, setBillingGroup] = useState("");
  const [form, setForm] = useState<OpenForm | null>(null);
  const [error, setError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const state = query.data;

  useEffect(() => {
    if (destination && !mutation.isPending && pendingWrites === 0) {
      // The workspace router updates its blocker in the same effect cycle.
      const navigation = window.setTimeout(() => {
        setDestination(undefined);
        navigate(destination);
      });
      return () => window.clearTimeout(navigation);
    }
  }, [destination, mutation.isPending, navigate, pendingWrites]);

  const chooseMonth = (month: string) => {
    if (InvoiceTimeMonthSchema.safeParse(month).success) {
      const next = new URLSearchParams(params);
      next.set("month", month);
      setParams(next, { replace: true });
    }
  };
  const submit = (command: InvoiceTimeCommand) => {
    setError(undefined);
    setFormError(undefined);
    mutation.mutate(command, {
      onSuccess: (result) => {
        setForm(null);
        if (result.projectId) {
          setProjectId(result.projectId);
        }
        if (result.invoiceId) {
          setDestination(`/invoices/${result.invoiceId}`);
          return;
        }
        const workDate =
          command.kind === "add-entry"
            ? command.workDate
            : command.kind === "stop"
              ? state?.timer?.workDate
              : undefined;
        const entryMonth = workDate?.slice(0, 7);
        if (entryMonth && entryMonth !== state?.month && !sourceInvoiceId) {
          setDestination(`/invoices/time?month=${encodeURIComponent(entryMonth)}`);
        }
      },
      onError: (failure) => {
        if (form) {
          setFormError(t("invoiceTime.saveFailed"));
        } else {
          const status = (failure as { status?: number }).status;
          setError(
            t(
              command.kind === "create-draft" && status === 409
                ? "invoiceTime.previewChanged"
                : "invoiceTime.saveFailed"
            )
          );
        }
      },
    });
  };
  const money = (cents: number, currency: string) =>
    new Intl.NumberFormat(i18n.language, { style: "currency", currency }).format(cents / 100);
  const localDate = (date: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(`${date}T00:00:00Z`)
    );
  const project = state && timeProject(state, projectId);
  const previewKey = (preview: { customerPartyId: string; currency: string }) =>
    JSON.stringify([preview.customerPartyId, preview.currency]);
  const preview =
    state?.previews.find((item) => previewKey(item) === billingGroup) ?? state?.previews[0];
  const visibleEntries = state?.entries.filter((entry) => {
    if (sourceInvoiceId) {
      return entry.invoiceId === sourceInvoiceId;
    }
    if (!preview || entry.invoiceId) {
      return true;
    }
    const entryProject = state.projects.find(({ id }) => id === entry.projectId);
    return (
      entryProject?.customerPartyId === preview.customerPartyId &&
      entryProject.currency === preview.currency
    );
  });
  const runningProject = state?.projects.find(({ id }) => id === state.timer?.projectId);
  const waitingForTimer = Boolean(
    state?.timer &&
    preview &&
    state.timer.workDate.startsWith(state.month) &&
    runningProject?.customerPartyId === preview.customerPartyId &&
    runningProject.currency === preview.currency
  );
  const openForm = (value: OpenForm) => {
    setFormError(undefined);
    setForm(value);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-foreground">{t("invoiceTime.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("invoiceTime.subtitle")}</p>
        </div>
        <Button variant="outline" onClick={() => navigate("/invoices")}>
          {t("nav.invoices")}
        </Button>
      </div>
      {query.isPending && (
        <LoadingSkeleton label={t("common.loading")} className="space-y-4">
          <div className="space-y-4">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-52 w-full rounded-xl" />
          </div>
        </LoadingSkeleton>
      )}
      {query.isError && !state && (
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="alert">
              {t(
                (query.error as { status?: number }).status === 403
                  ? "invoiceTime.accessDenied"
                  : "invoiceTime.loadFailed"
              )}
            </p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              {t("invoiceTime.retry")}
            </Button>
          </CardContent>
        </Card>
      )}
      {state && (
        <>
          <Card>
            <CardContent className="flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
              <div className="min-w-0 flex-1 basis-56">
                <h2 className="mb-3 text-lg font-semibold">{t("invoiceTime.timer")}</h2>
                {project ? (
                  <TimeProjectPicker
                    projects={state.projects}
                    value={project.id}
                    onChange={setProjectId}
                    disabled={Boolean(state.timer) || mutation.isPending}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">{t("invoiceTime.firstProject")}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {state.timer && <TimerDisplay startedAt={state.timer.startedAt} />}
                {project && (
                  <Button
                    disabled={mutation.isPending}
                    onClick={() =>
                      submit(
                        state.timer
                          ? { kind: "stop", timerId: state.timer.id }
                          : { kind: "start", projectId: project.id }
                      )
                    }
                  >
                    {t(state.timer ? "invoiceTime.stop" : "invoiceTime.start")}
                  </Button>
                )}
                <Button
                  variant={project ? "outline" : "default"}
                  disabled={mutation.isPending}
                  onClick={() => openForm({ kind: "project" })}
                >
                  {t("invoiceTime.newProject")}
                </Button>
              </div>
            </CardContent>
          </Card>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div
            className={
              sourceInvoiceId
                ? "grid gap-4"
                : "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,.75fr)]"
            }
          >
            <Card>
              <CardContent className="p-4 sm:p-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <h2 className="text-lg font-semibold">{t("invoiceTime.entries")}</h2>
                  {sourceInvoiceId ? (
                    <Button variant="outline" size="sm" onClick={() => navigate("/invoices/time")}>
                      {t("invoiceTime.title")}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!project || mutation.isPending}
                      onClick={() => openForm({ kind: "entry" })}
                    >
                      {t("invoiceTime.addEntry")}
                    </Button>
                  )}
                </div>
                {!sourceInvoiceId && (
                  <div className="mt-4 flex flex-wrap gap-3">
                    <label className="grid gap-2 text-sm font-medium">
                      {t("invoiceTime.month")}
                      <Input
                        type="month"
                        value={state.month}
                        onChange={(event) => chooseMonth(event.target.value)}
                      />
                    </label>
                    {state.previews.length > 1 && (
                      <label className="grid min-w-0 flex-1 basis-44 gap-2 text-sm font-medium">
                        {t("invoiceTime.billingClient")}
                        <select
                          className={timeSelectClass}
                          value={preview && previewKey(preview)}
                          onChange={(event) => setBillingGroup(event.target.value)}
                        >
                          {state.previews.map((item) => (
                            <option key={previewKey(item)} value={previewKey(item)}>
                              {item.customerName} · {item.currency}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                )}
                {visibleEntries?.length ? (
                  <ul className="mt-4 divide-y divide-border border-t border-border">
                    {visibleEntries.map((entry) => {
                      const entryProject = state.projects.find(({ id }) => id === entry.projectId);
                      return (
                        <li
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-3"
                        >
                          <div className="min-w-0 flex-1 basis-32 break-words">
                            <div className="text-sm font-medium">
                              {entry.description || entryProject?.name}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {localDate(entry.workDate)} · {entryProject?.name}
                            </div>
                          </div>
                          <span className="font-mono text-sm tabular-nums">
                            {durationLabel(entry.durationSeconds)}
                          </span>
                          {entry.invoiceId ? (
                            <Button
                              variant="link"
                              size="sm"
                              onClick={() => navigate(`/invoices/${entry.invoiceId}`)}
                            >
                              {t("invoiceTime.onInvoice")}
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={mutation.isPending}
                              onClick={() => openForm({ kind: "entry", entry })}
                              aria-label={t("invoiceTime.editNamed", {
                                name: entry.description || entryProject?.name,
                              })}
                            >
                              {t("common.edit")}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-4 text-sm text-muted-foreground">{t("invoiceTime.noEntries")}</p>
                )}
              </CardContent>
            </Card>
            {!sourceInvoiceId && (
              <Card>
                <CardContent className="space-y-4 p-4 sm:p-5">
                  <h2 className="text-lg font-semibold">{t("invoiceTime.preview")}</h2>
                  {preview ? (
                    <>
                      <div>
                        <p className="font-medium">{preview.customerName}</p>
                        <p className="text-sm text-muted-foreground">
                          {t("invoiceTime.previewCount", { count: preview.entryIds.length })}
                        </p>
                      </div>
                      <ul className="divide-y divide-border border-y border-border">
                        {preview.lines.map((line) => (
                          <li
                            key={line.projectId}
                            className="flex items-start justify-between gap-3 py-2 text-sm"
                          >
                            <div className="min-w-0 break-words">
                              <div className="font-medium">{line.name}</div>
                              <div className="text-muted-foreground">
                                {durationLabel(line.durationSeconds)} ×{" "}
                                {money(line.hourlyRateCents, preview.currency)}/
                                {t("invoiceTime.hour")}
                              </div>
                            </div>
                            <div className="whitespace-nowrap tabular-nums">
                              {money(line.subtotalCents, preview.currency)}
                            </div>
                          </li>
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm text-muted-foreground">
                          {t("invoiceTime.subtotal")}
                        </span>
                        <strong className="tabular-nums">
                          {money(preview.subtotalCents, preview.currency)}
                        </strong>
                      </div>
                      <Button
                        className="w-full"
                        disabled={mutation.isPending || waitingForTimer}
                        onClick={() =>
                          submit({
                            kind: "create-draft",
                            month: state.month,
                            customerPartyId: preview.customerPartyId,
                            currency: preview.currency,
                            version: preview.version,
                          })
                        }
                      >
                        {t("invoiceTime.createDraft")}
                      </Button>
                      {waitingForTimer && (
                        <p className="text-sm text-muted-foreground">
                          {t("invoiceTime.stopToDraft")}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">{t("invoiceTime.noUnbilled")}</p>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
          {form?.kind === "project" && (
            <InvoiceTimeProjectForm
              pending={mutation.isPending}
              onClose={() => setForm(null)}
              onSubmit={submit}
              error={formError}
            />
          )}
          {form?.kind === "entry" && project && (
            <InvoiceTimeEntryForm
              projects={state.projects}
              initialProjectId={project.id}
              entry={form.entry}
              initialDate={
                form.entry?.workDate ??
                (state.today.startsWith(state.month) ? state.today : `${state.month}-01`)
              }
              latestDate={state.today}
              pending={mutation.isPending}
              onClose={() => setForm(null)}
              onSubmit={submit}
              error={formError}
            />
          )}
        </>
      )}
    </div>
  );
}

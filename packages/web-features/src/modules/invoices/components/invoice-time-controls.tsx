import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { toast } from "sonner";
import type { InvoiceDto, InvoiceTimeState } from "@corely/contracts";
import { useInvoiceTime, useInvoiceTimeCommand } from "../hooks/use-invoice-time";
import { useInvoiceNavigate } from "../invoice-runtime";

export function TimerDisplay({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [startedAt]);
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const text = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
  return (
    <span role="timer" className="whitespace-nowrap font-mono tabular-nums">
      {text}
    </span>
  );
}

export function InvoiceTimeSourceLink({
  invoice,
}: {
  invoice: Pick<InvoiceDto, "id" | "sourceType" | "sourceId">;
}) {
  const { t } = useTranslation();
  const navigate = useInvoiceNavigate();
  if (invoice.sourceType !== "time_billing" || !invoice.sourceId) {
    return null;
  }
  const search = new URLSearchParams({ month: invoice.sourceId, invoiceId: invoice.id });
  return (
    <Button variant="link" className="px-0" onClick={() => navigate(`/invoices/time?${search}`)}>
      {t("invoiceTime.sourceEntries")}
    </Button>
  );
}

export function InvoiceTimeShortcut() {
  const { t } = useTranslation();
  const navigate = useInvoiceNavigate();
  const data = useInvoiceTime();
  const command = useInvoiceTimeCommand();
  const state = data.data;
  if (!state) {
    return null;
  }
  const project = state.projects.find(
    ({ id }) => id === (state.timer?.projectId ?? state.lastProjectId)
  );

  const toggle = () => {
    const action = state.timer
      ? ({ kind: "stop", timerId: state.timer.id } as const)
      : state.lastProjectId
        ? ({ kind: "start", projectId: state.lastProjectId } as const)
        : null;
    if (action) {
      command.mutate(action, { onError: () => toast.error(t("invoiceTime.saveFailed")) });
    } else {
      navigate("/invoices/time");
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {project && (
        <span className="max-w-40 truncate text-xs text-muted-foreground" title={project.name}>
          {project.name}
        </span>
      )}
      {state.timer && <TimerDisplay startedAt={state.timer.startedAt} />}
      <Button variant="outline" size="sm" onClick={toggle} disabled={command.isPending}>
        {state.timer
          ? t("invoiceTime.stop")
          : state.lastProjectId
            ? t("invoiceTime.start")
            : t("invoiceTime.title")}
      </Button>
      {(state.timer || state.lastProjectId) && (
        <Button variant="ghost" size="sm" onClick={() => navigate("/invoices/time")}>
          {t("invoiceTime.title")}
        </Button>
      )}
    </div>
  );
}

export function hasInvoiceBillingSource(invoice?: Pick<InvoiceDto, "sourceType">) {
  return invoice?.sourceType === "time_billing" || invoice?.sourceType === "appointment";
}

export function InvoiceSourceNotice({ invoice }: { invoice: InvoiceDto }) {
  const { t } = useTranslation();
  const isDraft = invoice.status === "DRAFT";
  if (invoice.sourceType !== "appointment" && !isDraft) {
    return null;
  }
  return (
    <p className="mb-4 rounded-md border border-border bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
      {invoice.sourceType === "appointment"
        ? t(isDraft ? "invoiceAppointment.draftNotice" : "invoiceAppointment.issuedNotice")
        : t("invoiceTime.draftFieldsLocked")}
    </p>
  );
}

export function timeProject(state: InvoiceTimeState, selection: string) {
  return (
    state.projects.find(({ id }) => id === (state.timer?.projectId ?? selection)) ??
    state.projects.find(({ id }) => id === state.lastProjectId) ??
    state.projects[0]
  );
}

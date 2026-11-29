import React, { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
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
  Label,
} from "@corely/ui";
import type { InvoiceTimeCommand, InvoiceTimeEntry, InvoiceTimeProject } from "@corely/contracts";
import { CustomerSelection } from "./invoice-form/CustomerSelection";
import type { InvoiceFormData } from "../schemas/invoice-form.schema";

export const timeSelectClass =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";

export function TimeProjectPicker({
  projects,
  value,
  onChange,
  disabled,
}: {
  projects: InvoiceTimeProject[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="grid min-w-0 gap-2 text-sm font-medium">
      {t("invoiceTime.project")}
      <select
        className={timeSelectClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.customerName} · {project.name}
          </option>
        ))}
      </select>
    </label>
  );
}

type SubmitProps = {
  pending: boolean;
  onClose: () => void;
  onSubmit: (command: InvoiceTimeCommand) => void;
  error?: string;
};

export function InvoiceTimeProjectForm({ pending, onClose, onSubmit, error }: SubmitProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [rate, setRate] = useState("");
  const customerForm = useForm<InvoiceFormData>();
  const customerPartyId = customerForm.watch("customerPartyId");
  const hourlyRateCents = Math.round(Number(rate) * 100);
  const valid = Boolean(name.trim() && customerPartyId && hourlyRateCents > 0);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("invoiceTime.newProject")}</DialogTitle>
          <DialogDescription>{t("invoiceTime.projectHelp")}</DialogDescription>
        </DialogHeader>
        <FormProvider {...customerForm}>
          <CustomerSelection />
        </FormProvider>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) {
              onSubmit({
                kind: "create-project",
                name,
                customerPartyId,
                currency: currency.toUpperCase(),
                hourlyRateCents,
              });
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="time-project-name">{t("invoiceTime.projectName")}</Label>
            <Input
              id="time-project-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={200}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="time-project-rate">{t("invoiceTime.hourlyRate")}</Label>
              <Input
                id="time-project-rate"
                type="number"
                inputMode="decimal"
                min="0.01"
                max="21474836.47"
                step="0.01"
                value={rate}
                onChange={(event) => setRate(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="time-project-currency">{t("invoiceTime.currency")}</Label>
              <Input
                id="time-project-currency"
                value={currency}
                onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                required
                pattern="[A-Z]{3}"
                maxLength={3}
              />
            </div>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" onClick={onClose} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {t("invoiceTime.newProject")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function InvoiceTimeEntryForm({
  projects,
  initialProjectId,
  initialDate,
  latestDate,
  entry,
  pending,
  onClose,
  onSubmit,
  error,
}: SubmitProps & {
  projects: InvoiceTimeProject[];
  initialProjectId: string;
  initialDate: string;
  latestDate: string;
  entry?: InvoiceTimeEntry;
}) {
  const { t } = useTranslation();
  const initialSeconds = entry?.durationSeconds ?? 0;
  const [projectId, setProjectId] = useState(entry?.projectId ?? initialProjectId);
  const [workDate, setWorkDate] = useState(initialDate);
  const [description, setDescription] = useState(entry?.description ?? "");
  const [hours, setHours] = useState(String(Math.floor(initialSeconds / 3600)));
  const [minutes, setMinutes] = useState(String(Math.floor(initialSeconds / 60) % 60));
  const [seconds, setSeconds] = useState(String(initialSeconds % 60));
  const durationSeconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  const title = t(entry ? "invoiceTime.editEntry" : "invoiceTime.addEntry");

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("invoiceTime.entryHelp")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (durationSeconds <= 0) {
              return;
            }
            const changes = { projectId, description, durationSeconds };
            onSubmit(
              entry
                ? {
                    kind: "edit-entry",
                    entryId: entry.id,
                    month: entry.workDate.slice(0, 7),
                    revision: entry.revision,
                    ...changes,
                  }
                : { kind: "add-entry", workDate, ...changes }
            );
          }}
        >
          <TimeProjectPicker
            projects={projects}
            value={projectId}
            onChange={setProjectId}
            disabled={pending}
          />
          <div className="space-y-2">
            <Label htmlFor="time-entry-date">{t("invoiceTime.date")}</Label>
            <Input
              id="time-entry-date"
              type="date"
              value={workDate}
              onChange={(event) => setWorkDate(event.target.value)}
              required
              max={latestDate}
              readOnly={Boolean(entry)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="time-entry-description">{t("invoiceTime.description")}</Label>
            <Input
              id="time-entry-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={200}
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="grid gap-2 text-sm font-medium">
              {t("invoiceTime.hours")}
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={596523}
                value={hours}
                onChange={(event) => setHours(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              {t("invoiceTime.minutes")}
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={59}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm font-medium">
              {t("invoiceTime.seconds")}
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={59}
                value={seconds}
                onChange={(event) => setSeconds(event.target.value)}
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" onClick={onClose} disabled={pending}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || durationSeconds <= 0 || durationSeconds > 2147483647}
            >
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

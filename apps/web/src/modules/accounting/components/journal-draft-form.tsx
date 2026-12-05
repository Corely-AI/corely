import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button, Input, Label, Textarea } from "@corely/ui";
import type { CreateJournalEntryInput } from "@corely/contracts";
import {
  createJournalEntryFormSchema,
  type JournalEntryFormData,
} from "../schemas/journal-entry.schema";
import { JournalLinesEditor } from "./JournalLinesEditor";

type DraftFormProps = {
  draft: JournalEntryFormData;
  currency: string;
  pending: boolean;
  onSave: (input: CreateJournalEntryInput) => void;
};

export function JournalDraftForm({ draft, currency, pending, onSave }: DraftFormProps) {
  const { t } = useTranslation();
  const form = useForm<JournalEntryFormData>({
    defaultValues: draft,
    resolver: zodResolver(createJournalEntryFormSchema(t)),
  });
  const { errors } = form.formState;

  return (
    <form
      onSubmit={form.handleSubmit((value) =>
        onSave({
          ...value,
          lines: value.lines.map(({ lineMemo, reference, tags, ...line }) => ({
            ...line,
            lineMemo: lineMemo ?? undefined,
            reference: reference ?? undefined,
            tags: tags ?? undefined,
          })),
        })
      )}
    >
      <fieldset disabled={pending} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="journal-posting-date">{t("accounting.journalEntries.date")}</Label>
          <Input
            id="journal-posting-date"
            type="date"
            {...form.register("postingDate")}
            aria-invalid={Boolean(errors.postingDate)}
          />
          {errors.postingDate?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.postingDate.message}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="journal-memo">{t("accounting.journalEntries.memo")}</Label>
          <Textarea
            id="journal-memo"
            maxLength={500}
            {...form.register("memo")}
            aria-invalid={Boolean(errors.memo)}
          />
          {errors.memo?.message && (
            <p role="alert" className="text-sm text-destructive">
              {errors.memo.message}
            </p>
          )}
        </div>
        <JournalLinesEditor control={form.control} currency={currency} disabled={pending} />
        {errors.lines && (
          <p role="alert" className="text-sm text-destructive">
            {errors.lines.message ?? t("accounting.operations.invalidLines")}
          </p>
        )}
        <Button type="submit">
          {t(pending ? "common.saving" : "accounting.operations.saveDraft")}
        </Button>
      </fieldset>
    </form>
  );
}

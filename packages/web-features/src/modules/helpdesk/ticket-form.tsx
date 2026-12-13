import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, Textarea } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  SUPPORT_TICKET_MAX_ATTACHMENTS,
  SupportTicketCategorySchema,
  type SupportTicketCategory,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import { fill, helpdeskCopy, helpdeskErrorKind } from "./helpdesk-copy";
import { helpdeskKeys } from "./helpdesk-queries";
import {
  selectImages,
  SUPPORT_IMAGE_ACCEPT,
  SUPPORT_IMAGE_MAX_MB,
  toAttachment,
  type SelectedImage,
} from "./support-images";
import { selectClass } from "./ticket-list-shared";

type FieldError = "category" | "title" | "description";

/** Submit a ticket. A retry of the same content reuses its idempotency key. */
export function TicketForm({
  client,
  scope,
  locale = "en",
  basePath = "/support",
}: {
  client: HelpdeskClient;
  scope: string;
  locale?: string;
  basePath?: string;
}) {
  const t = helpdeskCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<SupportTicketCategory | "">("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<SelectedImage[]>([]);
  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);
  const [uploadNotice, setUploadNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "submitting" | "uploading">("");
  // One key per distinct submission: retrying unchanged input can never create a second ticket.
  const retryKeys = useRef(new Map<string, string>());
  const submission = useRef<AbortController>();
  useEffect(() => () => submission.current?.abort(), [scope]);

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    const accepted = selectImages(files, SUPPORT_TICKET_MAX_ATTACHMENTS - images.length);
    setUploadNotice(accepted.length < files.length ? t.attachmentsRejected : "");
    setImages((current) => [...current, ...accepted]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const invalid: FieldError[] = [
      ...(category ? [] : ["category" as const]),
      ...(title.trim().length >= 3 ? [] : ["title" as const]),
      ...(description.trim() ? [] : ["description" as const]),
    ];
    setFieldErrors(invalid);
    setError("");
    if (invalid.length || !category || submission.current) {
      return;
    }
    const content = {
      category,
      title: title.trim(),
      description: description.trim(),
    };
    const signature = JSON.stringify(content);
    const idempotencyKey = retryKeys.current.get(signature) ?? crypto.randomUUID();
    retryKeys.current.set(signature, idempotencyKey);
    const controller = new AbortController();
    submission.current = controller;
    const { signal } = controller;
    setBusy("submitting");
    try {
      const detail = await client.submit({ ...content, idempotencyKey }, signal);
      retryKeys.current.delete(signature);
      void queryClient.invalidateQueries({ queryKey: helpdeskKeys.lists(scope) });
      if (signal.aborted) {
        return;
      }
      // The ticket exists from here on. A failed image never blocks it; the ticket page says so
      // and lets the requester add the image again.
      let failedImages = 0;
      if (images.length) {
        setBusy("uploading");
        for (const image of images) {
          await toAttachment(image)
            .then((body) => {
              signal.throwIfAborted();
              return client.attach(detail.ticket.id, body, signal);
            })
            .catch(() => {
              failedImages += 1;
            });
          if (signal.aborted) {
            return;
          }
        }
      }
      navigate(`${basePath}/tickets/${detail.ticket.id}`, { state: { failedImages } });
    } catch (failure: unknown) {
      if (signal.aborted) {
        return;
      }
      const kind = helpdeskErrorKind(failure);
      setError(
        kind === "denied" ? t.errors.denied : kind === "invalid" ? t.errors.invalid : t.submitFailed
      );
      setBusy("");
    } finally {
      if (submission.current === controller) {
        submission.current = undefined;
      }
    }
  }

  const clearError = (field: FieldError) =>
    setFieldErrors((current) => current.filter((item) => item !== field));
  const has = (field: FieldError) => fieldErrors.includes(field);
  return (
    <PageLayout>
      <PageHeader title={t.newTitle} subtitle={t.newIntro} back={{ label: t.back, to: basePath }} />
      <form
        aria-label={t.newTitle}
        className="grid w-full max-w-2xl gap-5 rounded-lg border border-border bg-card p-4 sm:p-6"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <div className="grid gap-1">
          <Label htmlFor="support-category">{t.colCategory}</Label>
          <select
            id="support-category"
            className={selectClass}
            value={category}
            aria-invalid={has("category")}
            aria-describedby={has("category") ? "support-category-error" : undefined}
            onChange={(event) => {
              setCategory(event.target.value as SupportTicketCategory | "");
              clearError("category");
            }}
          >
            <option value="">{t.chooseCategory}</option>
            {SupportTicketCategorySchema.options.map((value) => (
              <option key={value} value={value}>
                {t.category[value]}
              </option>
            ))}
          </select>
          {has("category") && (
            <p id="support-category-error" className="text-sm text-destructive">
              {t.categoryRequired}
            </p>
          )}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="support-title">{t.fieldTitle}</Label>
          <Input
            id="support-title"
            maxLength={160}
            value={title}
            aria-invalid={has("title")}
            aria-describedby={has("title") ? "support-title-error" : undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              clearError("title");
            }}
          />
          {has("title") && (
            <p id="support-title-error" className="text-sm text-destructive">
              {t.titleRequired}
            </p>
          )}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="support-description">{t.fieldDescription}</Label>
          <Textarea
            id="support-description"
            rows={6}
            maxLength={4000}
            value={description}
            aria-invalid={has("description")}
            aria-describedby={
              has("description") ? "support-description-error" : "support-description-hint"
            }
            onChange={(event) => {
              setDescription(event.target.value);
              clearError("description");
            }}
          />
          <p id="support-description-hint" className="text-sm text-muted-foreground">
            {t.descriptionHint}
          </p>
          {has("description") && (
            <p id="support-description-error" className="text-sm text-destructive">
              {t.descriptionRequired}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="support-attachments">{t.attachments}</Label>
          <input
            id="support-attachments"
            type="file"
            accept={SUPPORT_IMAGE_ACCEPT}
            multiple
            className="max-w-full text-sm"
            disabled={Boolean(busy) || images.length >= SUPPORT_TICKET_MAX_ATTACHMENTS}
            aria-describedby="support-attachments-hint"
            onChange={addFiles}
          />
          <p id="support-attachments-hint" className="text-sm text-muted-foreground">
            {fill(t.attachmentsHint, {
              max: SUPPORT_TICKET_MAX_ATTACHMENTS,
              size: SUPPORT_IMAGE_MAX_MB,
            })}
          </p>
          <p role="status" className="text-sm">
            {busy === "uploading" ? t.uploading : uploadNotice}
          </p>
          {images.length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {images.map(({ key, file }) => (
                <li
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm"
                >
                  <span className="min-w-0 break-all">{file.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={Boolean(busy)}
                    aria-label={fill(t.removeAttachment, { name: file.name })}
                    onClick={() =>
                      setImages((current) => current.filter((item) => item.key !== key))
                    }
                  >
                    {t.remove}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={Boolean(busy)}>
            {busy === "uploading" ? t.uploading : busy ? t.submitting : t.submit}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              submission.current?.abort();
              navigate(basePath);
            }}
          >
            {t.cancel}
          </Button>
        </div>
      </form>
    </PageLayout>
  );
}

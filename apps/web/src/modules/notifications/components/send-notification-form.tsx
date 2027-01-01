import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@corely/ui";
import {
  MAX_BROADCAST_BODY_LENGTH,
  MAX_BROADCAST_TITLE_LENGTH,
  NotificationBroadcastDestinationSchema,
  type ReviewNotificationBroadcastRequest,
} from "@corely/contracts";
import { useReviewBroadcast, useSendBroadcast } from "../hooks/use-notification-broadcasts";
import { RecipientPicker } from "./recipient-picker";

const NO_DESTINATION = "NONE";
const emptyForm = {
  title: "",
  body: "",
  destination: NO_DESTINATION,
  audience: "ALL" as "ALL" | "SELECTED",
  userIds: [] as string[],
};

const statusOf = (error: unknown) =>
  typeof error === "object" && error && "status" in error ? error.status : undefined;

/** Write, review the recipient count, then confirm. Editing anything discards the review. */
export function SendNotificationForm() {
  const { t } = useTranslation();
  const [form, setForm] = useState(emptyForm);
  const [missing, setMissing] = useState<"title" | "body" | "people">();
  const review = useReviewBroadcast();
  const send = useSendBroadcast();

  const title = form.title.trim();
  const body = form.body.trim();
  const destination = NotificationBroadcastDestinationSchema.safeParse(form.destination).data;
  const request: ReviewNotificationBroadcastRequest = {
    title,
    body,
    ...(destination ? { destination } : {}),
    audience:
      form.audience === "ALL" ? { kind: "ALL" } : { kind: "SELECTED", userIds: form.userIds },
  };
  // A response for an older version of the form must not open the confirmation.
  const reviewed =
    review.data && JSON.stringify(review.variables) === JSON.stringify(request)
      ? review.data
      : undefined;

  // The confirmation holds the focus, so give it back to the form when it closes.
  const titleInput = useRef<HTMLInputElement>(null);
  const wasConfirming = useRef(false);
  const isConfirming = Boolean(reviewed);
  useEffect(() => {
    if (isConfirming) {
      wasConfirming.current = true;
    } else if (wasConfirming.current && !send.isPending) {
      wasConfirming.current = false;
      if (document.activeElement === document.body) {
        titleInput.current?.focus();
      }
    }
  }, [isConfirming, send.isPending]);

  const change = (next: Partial<typeof emptyForm>) => {
    setForm((current) => ({ ...current, ...next }));
    setMissing(undefined);
    review.reset();
    send.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const required = !title
      ? "title"
      : !body
        ? "body"
        : form.audience === "SELECTED" && form.userIds.length === 0
          ? "people"
          : undefined;
    setMissing(required);
    if (!required) {
      send.reset();
      review.mutate(request);
    }
  };

  const confirm = (id: string) =>
    send.mutate(id, {
      onSuccess: () => {
        toast.success(t("notifications.send.sent"));
        change(emptyForm);
      },
      onError: (cause) => {
        // An expired draft cannot be retried, so return to the review step.
        if (statusOf(cause) === 409) {
          review.reset();
        }
      },
    });

  const error = missing
    ? t(`notifications.send.missing.${missing}`)
    : send.error
      ? t(statusOf(send.error) === 409 ? "notifications.send.expired" : "notifications.send.failed")
      : review.error
        ? t(
            statusOf(review.error) === 400
              ? "notifications.send.peopleChanged"
              : "notifications.send.reviewFailed"
          )
        : undefined;

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-5" noValidate>
      {/* Editing would detach the running send and allow the same message to be sent twice. */}
      <fieldset disabled={send.isPending} className="min-w-0 space-y-5">
        <div className="space-y-2">
          <Label htmlFor="notification-title">{t("notifications.send.titleLabel")}</Label>
          <Input
            ref={titleInput}
            id="notification-title"
            value={form.title}
            maxLength={MAX_BROADCAST_TITLE_LENGTH}
            aria-invalid={missing === "title"}
            onChange={(event) => change({ title: event.target.value })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="notification-body">{t("notifications.send.bodyLabel")}</Label>
          <Textarea
            id="notification-body"
            rows={4}
            value={form.body}
            maxLength={MAX_BROADCAST_BODY_LENGTH}
            aria-invalid={missing === "body"}
            onChange={(event) => change({ body: event.target.value })}
          />
          <p className="text-right text-xs tabular-nums text-muted-foreground">
            {form.body.length} / {MAX_BROADCAST_BODY_LENGTH}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="notification-destination">{t("notifications.send.destination")}</Label>
          <Select
            disabled={send.isPending}
            value={form.destination}
            onValueChange={(value) => change({ destination: value })}
          >
            <SelectTrigger id="notification-destination">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[NO_DESTINATION, ...NotificationBroadcastDestinationSchema.options].map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`notifications.send.destinations.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="notification-audience">{t("notifications.send.audience")}</Label>
          <Select
            disabled={send.isPending}
            value={form.audience}
            onValueChange={(value) => change({ audience: value === "ALL" ? "ALL" : "SELECTED" })}
          >
            <SelectTrigger id="notification-audience">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">{t("notifications.send.audiences.ALL")}</SelectItem>
              <SelectItem value="SELECTED">{t("notifications.send.audiences.SELECTED")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {form.audience === "SELECTED" && (
          <RecipientPicker selected={form.userIds} onChange={(userIds) => change({ userIds })} />
        )}
      </fieldset>
      {(title || body) && (
        <div className="space-y-1 rounded-md border border-border bg-muted/40 p-4">
          <p className="text-xs font-semibold text-muted-foreground">
            {t("notifications.send.preview")}
          </p>
          <p className="break-words text-sm font-semibold">{title}</p>
          <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{body}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {reviewed ? (
        <div role="status" className="space-y-3 rounded-md border border-primary bg-primary/5 p-4">
          <p className="font-semibold">
            {t("notifications.send.recipientCount", { count: reviewed.recipientCount })}
          </p>
          <p className="text-sm text-muted-foreground">{t("notifications.send.confirmBody")}</p>
          {/* Focus the safe choice, so a repeated Enter cannot send. */}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={send.isPending} onClick={() => confirm(reviewed.id)}>
              {t(send.isPending ? "notifications.send.sending" : "notifications.send.confirm")}
            </Button>
            <Button
              type="button"
              variant="outline"
              autoFocus
              disabled={send.isPending}
              onClick={() => change({})}
            >
              {t("notifications.send.edit")}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="submit" disabled={review.isPending}>
          {t(review.isPending ? "notifications.send.reviewing" : "notifications.send.review")}
        </Button>
      )}
    </form>
  );
}

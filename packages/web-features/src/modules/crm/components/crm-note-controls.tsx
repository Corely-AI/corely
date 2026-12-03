import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CrmNoteAttachmentSchema,
  type CrmNoteAttachment,
  type TimelineItem,
  type UploadCrmNoteAttachment,
} from "@corely/contracts";
import { Button, Input } from "@corely/ui";
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { normalizeError } from "@corely/api-client";
import { crmNotesApi } from "@corely/web-shared/lib/crm-notes-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";

export function CrmNoteControls({ item }: { item: TimelineItem }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: access } = useEffectivePermissions();
  const canManage = hasPermission(access?.permissions, "crm.activities.manage");
  const [file, setFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replay = useRef<{ signature: string; key: string }>();
  const removalKeys = useRef(new Map<string, string>());
  const pinned = item.metadata?.pinned === true;
  const attachments = (
    Array.isArray(item.metadata?.attachments) ? item.metadata.attachments : []
  ).flatMap((raw) => {
    const parsed = CrmNoteAttachmentSchema.safeParse(raw);
    return parsed.success ? [parsed.data] : [];
  });
  const mutation = useMutation({
    mutationFn: async (operation: "pin" | "upload") => {
      let upload: Omit<UploadCrmNoteAttachment, "idempotencyKey"> | undefined;
      if (operation === "upload") {
        if (!file || file.size === 0 || file.size > 5 * 1024 * 1024) {
          throw new Error(t("crm.notes.fileLimit"));
        }
        const contentType = CrmNoteAttachmentSchema.shape.contentType.safeParse(file.type);
        if (!contentType.success) {
          throw new Error(t("crm.notes.fileLimit"));
        }
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error(t("common.error")));
          reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
          reader.readAsDataURL(file);
        });
        upload = { fileName: file.name, contentType: contentType.data, base64 };
      }
      const signature = JSON.stringify([operation, item.id, pinned, upload]);
      if (replay.current?.signature !== signature) {
        replay.current = { signature, key: crypto.randomUUID() };
      }
      return upload
        ? crmNotesApi.upload(item.id, { ...upload, idempotencyKey: replay.current.key })
        : crmNotesApi.pin(item.id, { pinned: !pinned, idempotencyKey: replay.current.key });
    },
    onSuccess: () => {
      replay.current = undefined;
      setFile(null);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      void client.invalidateQueries();
    },
  });
  const download = useMutation({
    mutationFn: async (attachment: CrmNoteAttachment) => {
      if (!attachment.id || !attachment.fileName) {
        throw new Error(t("common.error"));
      }
      const blob = await crmNotesApi.download(item.id, attachment.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = attachment.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => {
      let key = removalKeys.current.get(id);
      if (!key) {
        key = crypto.randomUUID();
        removalKeys.current.set(id, key);
      }
      return crmNotesApi.remove(item.id, id, key);
    },
    onSuccess: (_result, id) => {
      removalKeys.current.delete(id);
      void client.invalidateQueries();
    },
  });
  return (
    <div className="space-y-2 pt-2">
      {pinned && <p className="text-xs font-medium">{t("crm.notes.pinned")}</p>}
      {attachments.map((attachment) => (
        <div key={attachment.id} className="flex flex-wrap gap-2 items-center">
          <Button
            variant="link"
            className="h-auto p-0 max-w-full truncate"
            disabled={download.isPending || remove.isPending}
            onClick={() => download.mutate(attachment)}
          >
            {attachment.fileName}
          </Button>
          {canManage && (
            <ConfirmDeleteDialog
              title={t("crm.notes.remove", { name: attachment.fileName })}
              description={t("crm.notes.removeConfirm")}
              confirmLabel={t("common.delete")}
              cancelLabel={t("common.cancel")}
              isLoading={remove.isPending}
              onConfirm={() => {
                if (attachment.id) {
                  remove.mutate(attachment.id);
                }
              }}
              trigger={
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={remove.isPending || mutation.isPending}
                  aria-label={t("crm.notes.remove", { name: attachment.fileName })}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              }
            />
          )}
        </div>
      ))}
      {canManage && (
        <div className="flex flex-wrap gap-2 items-center">
          <Button
            size="sm"
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate("pin")}
          >
            {t(pinned ? "crm.notes.unpin" : "crm.notes.pin")}
          </Button>
          <details className="w-full">
            <summary className="text-sm cursor-pointer py-2">{t("crm.notes.upload")}</summary>
            <p className="text-xs text-muted-foreground pb-2">{t("crm.notes.fileLimit")}</p>
            <Input
              ref={inputRef}
              type="file"
              className="w-full sm:max-w-72"
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              aria-label={t("crm.notes.attachmentFor", { subject: item.subject })}
              disabled={mutation.isPending || attachments.length >= 10}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={mutation.isPending || !file}
              onClick={() => mutation.mutate("upload")}
            >
              {t("crm.notes.upload")}
            </Button>
          </details>
        </div>
      )}
      {(mutation.isError || download.isError || remove.isError) && (
        <p
          role="alert"
          className="rounded border border-destructive/70 bg-destructive/10 p-3 text-sm text-foreground"
        >
          {normalizeError(mutation.error ?? download.error ?? remove.error).detail}
        </p>
      )}
    </div>
  );
}

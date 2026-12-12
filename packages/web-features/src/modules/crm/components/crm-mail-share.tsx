import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Share2 } from "lucide-react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmMailMessageDto, ShareCrmMailMessage } from "@corely/contracts";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { CrmRecordPicker } from "./crm-record-picker";
import { ImportError, useImportRequestKey } from "./crm-import-ui";
export function CrmMailShare({ message }: { message: CrmMailMessageDto }) {
  const { t } = useTranslation(),
    signal = useCrmScopeSignal(),
    requests = useImportRequestKey();
  const [open, setOpen] = useState(false),
    [target, setTarget] = useState<ShareCrmMailMessage["target"]>();
  const mutation = useMutation({
    mutationFn: () =>
      crmMailApi.share(
        message.mailboxId,
        message.id,
        { target: target!, confirmed: true, idempotencyKey: requests.get(JSON.stringify(target)) },
        signal()
      ),
  });
  return (
    <>
      <Button
        size="icon"
        className="size-11"
        variant="ghost"
        aria-label={t("crm.mail.share") + ": " + (message.subject || t("crm.mail.noSubject"))}
        onClick={() => setOpen(true)}
      >
        <Share2 className="size-4" aria-hidden="true" />
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!mutation.isPending) {
            setOpen(value);
          }
        }}
      >
        <DialogContent closeLabel={t("common.close")} className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("crm.mail.share")}</DialogTitle>
            <DialogDescription>{t("crm.mail.shareHelp")}</DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border bg-muted p-3 break-words text-sm">
            <p className="font-medium">{message.subject}</p>
            <p className="mt-2 whitespace-pre-wrap">{message.bodyPreview || message.snippet}</p>
          </div>
          <CrmRecordPicker
            value={target}
            onChange={setTarget}
            disabled={mutation.isPending || mutation.isSuccess}
          />
          {mutation.isError && <ImportError error={mutation.error} />}
          {mutation.isSuccess && (
            <p role="status" className="text-sm">
              {t("crm.mail.shared")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!mutation.isSuccess && (
              <Button
                variant="accent"
                disabled={!target || mutation.isPending}
                onClick={() => mutation.mutate()}
              >
                {t("crm.mail.confirmShare")}
              </Button>
            )}
            <Button variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>
              {t("common.close")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

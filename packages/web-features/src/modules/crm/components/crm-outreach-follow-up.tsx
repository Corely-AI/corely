import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Textarea,
  Input,
  Label,
} from "@corely/ui";
import type { CrmMailRecordTarget } from "@corely/contracts";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { ImportError, useImportRequestKey } from "./crm-import-ui";

export function CrmOutreachFollowUp({
  target,
  call = false,
  personId,
  onClose,
  restoreFocus,
  requestKeys,
  requestScope,
  actionLabel,
}: {
  target: CrmMailRecordTarget;
  call?: boolean;
  personId?: string | null;
  onClose?: () => void;
  restoreFocus?: () => void;
  requestKeys?: ReturnType<typeof useImportRequestKey>;
  requestScope?: string;
  actionLabel?: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: access } = useEffectivePermissions();
  const id = useId();
  const localRequests = useImportRequestKey();
  const requests = requestKeys ?? localRequests;
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const label = actionLabel ?? t(call ? "ui.crm-lead-board.logCall" : "crm.outreach.followUp");
  const create = useMutation({
    mutationFn: ({ intent, value }: { intent: string; value: string }) =>
      crmApi.createActivity({
        type: call ? "CALL" : "TASK",
        subject: label,
        ...(call ? { body: value } : { dueAt: value }),
        ...(personId ? { partyId: personId } : {}),
        ...(target.type === "lead"
          ? { leadId: target.id }
          : target.type === "deal"
            ? { dealId: target.id }
            : { partyId: target.id }),
        idempotencyKey: requests.get(intent),
      }),
    onSuccess: (_result, { intent }) => {
      requests.forget(intent);
      void client.invalidateQueries();
    },
    onSettled: () => {
      submitting.current = false;
    },
  });
  if (!hasPermission(access?.permissions, "crm.activities.manage")) {
    return null;
  }
  return (
    <Dialog
      open={onClose ? true : open}
      onOpenChange={(next) => {
        if (submitting.current || create.isPending) return;
        if (!next && onClose) {
          onClose();
          return;
        }
        if (!next && !create.isError) {
          create.reset();
          localRequests.clear();
          setTime("");
        }
        setOpen(next);
      }}
    >
      {!onClose && (
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            {label}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        closeLabel={t("common.close")}
        onCloseAutoFocus={(event) => {
          if (!restoreFocus) return;
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {t(call ? "ui.crm-lead-board.logCallHelp" : "crm.outreach.followUpHelp")}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (submitting.current || create.isSuccess || !time.trim()) return;
            submitting.current = true;
            const value = call ? time.trim() : new Date(time).toISOString();
            create.mutate({
              value,
              intent: JSON.stringify([requestScope, target, call, personId, label, value]),
            });
          }}
        >
          <Label htmlFor={id}>
            {t(call ? "ui.crm-lead-board.callNotes" : "crm.outreach.dueAt")}
          </Label>
          {call ? (
            <Textarea
              required
              id={id}
              value={time}
              disabled={create.isPending || create.isSuccess}
              onChange={(event) => setTime(event.target.value)}
            />
          ) : (
            <Input
              required
              id={id}
              type="datetime-local"
              value={time}
              disabled={create.isPending || create.isSuccess}
              onChange={(event) => setTime(event.target.value)}
            />
          )}
          {create.isError && <ImportError error={create.error} />}
          {create.isSuccess && <p role="status">{t("crm.activity.created")}</p>}
          <Button type="submit" disabled={create.isPending || !time || create.isSuccess}>
            {t("common.save")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

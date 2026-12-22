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
}: {
  target: CrmMailRecordTarget;
  call?: boolean;
  personId?: string | null;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: access } = useEffectivePermissions();
  const id = useId();
  const requests = useImportRequestKey();
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const label = t(call ? "ui.crm-lead-board.logCall" : "crm.outreach.followUp");
  const create = useMutation({
    mutationFn: () =>
      crmApi.createActivity({
        type: call ? "CALL" : "TASK",
        subject: label,
        ...(call ? { body: time.trim() } : { dueAt: new Date(time).toISOString() }),
        ...(personId ? { partyId: personId } : {}),
        ...(target.type === "lead"
          ? { leadId: target.id }
          : target.type === "deal"
            ? { dealId: target.id }
            : { partyId: target.id }),
        idempotencyKey: requests.get(JSON.stringify([target, time])),
      }),
    onSuccess: () => void client.invalidateQueries(),
    onSettled: () => {
      submitting.current = false;
    },
  });
  if (!hasPermission(access?.permissions, "crm.activities.manage")) {
    return null;
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (create.isPending) return;
        if (next && create.isSuccess) {
          create.reset();
          requests.clear();
          setTime("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t("common.close")}>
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
            create.mutate();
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
              onChange={(event) => setTime(event.target.value)}
            />
          ) : (
            <Input
              required
              id={id}
              type="datetime-local"
              value={time}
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

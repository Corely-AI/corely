import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@corely/ui";
import type { CrmMailRecordTarget } from "@corely/contracts";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { ImportError, useImportRequestKey } from "./crm-import-ui";

export function CrmOutreachFollowUp({ target }: { target: CrmMailRecordTarget }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data: access } = useEffectivePermissions();
  const id = useId();
  const requests = useImportRequestKey();
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const create = useMutation({
    mutationFn: () =>
      crmApi.createActivity({
        type: "TASK",
        subject: t("crm.outreach.followUp"),
        dueAt: new Date(time).toISOString(),
        ...(target.type === "lead"
          ? { leadId: target.id }
          : target.type === "deal"
            ? { dealId: target.id }
            : { partyId: target.id }),
        idempotencyKey: requests.get(JSON.stringify([target, time])),
      }),
    onSuccess: () => void client.invalidateQueries(),
  });
  if (!hasPermission(access?.permissions, "crm.activities.manage")) {
    return null;
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="ms-2"
        onClick={() => {
          if (create.isSuccess) {
            create.reset();
            requests.clear();
            setTime("");
          }
          setOpen(true);
        }}
      >
        {t("crm.outreach.followUp")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={t("common.close")}>
          <DialogHeader>
            <DialogTitle>{t("crm.outreach.followUp")}</DialogTitle>
            <DialogDescription>{t("crm.outreach.followUpHelp")}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <Label htmlFor={id}>{t("crm.outreach.dueAt")}</Label>
            <Input
              required
              id={id}
              type="datetime-local"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
            {create.isError && <ImportError error={create.error} />}
            {create.isSuccess && <p role="status">{t("crm.activity.created")}</p>}
            <Button type="submit" disabled={create.isPending || !time || create.isSuccess}>
              {t("common.save")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

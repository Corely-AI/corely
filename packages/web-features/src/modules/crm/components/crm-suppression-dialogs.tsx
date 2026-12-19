import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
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
  Textarea,
} from "@corely/ui";
import type { CrmSuppression } from "@corely/contracts";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { ImportError } from "./crm-import-ui";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const minRemovalReason = 3;

/** Adds an address to the suppression list so batch email skips it. */
export function CrmAddSuppressionDialog() {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const requestKey = useRequestKey();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const valid = emailPattern.test(email.trim());
  const add = useMutation({
    mutationFn: () => {
      const input = {
        email: email.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      return crmAudienceApi.addSuppression({
        ...input,
        idempotencyKey: requestKey.get(JSON.stringify(input)),
      });
    },
    onSuccess: async () => {
      requestKey.reset();
      setOpen(false);
      setEmail("");
      setNote("");
      await client.invalidateQueries({ queryKey: key("suppressions") });
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!add.isPending) {
          setOpen(next);
        }
      }}
    >
      <Button variant="accent" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden="true" />
        {t("crm.suppressions.add")}
      </Button>
      <DialogContent className="max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid && !add.isPending) {
              add.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("crm.suppressions.add")}</DialogTitle>
            <DialogDescription>{t("crm.suppressions.addHelp")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={id + "-email"}>{t("common.email")}</Label>
            <Input
              id={id + "-email"}
              type="email"
              value={email}
              maxLength={320}
              required
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-note"}>
              {t("crm.suppressions.note")} ({t("common.optional")})
            </Label>
            <Textarea
              id={id + "-note"}
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {add.isError && <ImportError error={add.error} />}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={add.isPending}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || add.isPending}>
              {t(add.isPending ? "common.saving" : "crm.suppressions.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Removes an address from the suppression list. The reason is required and audited. */
export function CrmRemoveSuppressionDialog({
  suppression,
  onClose,
}: {
  suppression: CrmSuppression;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const requestKey = useRequestKey();
  const [reason, setReason] = useState("");
  const ready = reason.trim().length >= minRemovalReason;
  const remove = useMutation({
    mutationFn: () =>
      crmAudienceApi.removeSuppression(suppression.id, {
        reason: reason.trim(),
        idempotencyKey: requestKey.get(reason.trim()),
      }),
    onSuccess: async () => {
      requestKey.reset();
      await client.invalidateQueries({ queryKey: key("suppressions") });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !remove.isPending) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !remove.isPending) {
              remove.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("crm.suppressions.removeTitle")}</DialogTitle>
            <DialogDescription>
              {t("crm.suppressions.removeHelp", { email: suppression.email })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={id + "-reason"}>{t("common.reason")}</Label>
            <Textarea
              id={id + "-reason"}
              value={reason}
              maxLength={500}
              required
              aria-describedby={id + "-reason-help"}
              onChange={(event) => setReason(event.target.value)}
            />
            <p id={id + "-reason-help"} className="text-xs text-muted-foreground">
              {t("crm.suppressions.reasonHelp")}
            </p>
          </div>
          {remove.isError && <ImportError error={remove.error} />}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={remove.isPending} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!ready || remove.isPending}>
              {t(remove.isPending ? "common.saving" : "crm.suppressions.remove")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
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
  Textarea,
} from "@corely/ui";
import {
  CrmEmailPermissionBasisSchema,
  type CrmEmailPermission,
  type CrmEmailPermissionBasis,
} from "@corely/contracts";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { CrmSelect } from "./crm-select";
import { ImportError } from "./crm-import-ui";

export const minPermissionReason = 3;

/** Records a new email permission basis. The reason is required and audited. */
export function CrmEmailPermissionDialog({
  partyId,
  current,
  onClose,
}: {
  partyId: string;
  current: CrmEmailPermission;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const requestKey = useRequestKey();
  const [basis, setBasis] = useState<CrmEmailPermissionBasis>(current.basis);
  const [source, setSource] = useState(current.source ?? "");
  const [grantedAt, setGrantedAt] = useState(current.grantedAt?.slice(0, 10) ?? "");
  const [reason, setReason] = useState("");
  const ready = source.trim().length > 0 && reason.trim().length >= minPermissionReason;
  const save = useMutation({
    mutationFn: () => {
      const input = {
        basis,
        source: source.trim(),
        ...(grantedAt ? { grantedAt } : {}),
        reason: reason.trim(),
      };
      return crmAudienceApi.setEmailPermission(partyId, {
        ...input,
        idempotencyKey: requestKey.get(JSON.stringify(input)),
      });
    },
    onSuccess: (permission) => {
      requestKey.reset();
      client.setQueryData(key("email-permission", partyId), permission);
      void client.invalidateQueries({ queryKey: key("segments") });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !save.isPending) {
              save.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("crm.audience.permission.edit")}</DialogTitle>
            <DialogDescription>{t("crm.audience.permission.editHelp")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={id + "-basis"}>{t("crm.audience.permission.basisLabel")}</Label>
            <CrmSelect
              id={id + "-basis"}
              className="w-full"
              value={basis}
              onValueChange={(value) => {
                const parsed = CrmEmailPermissionBasisSchema.safeParse(value);
                if (parsed.success) {
                  setBasis(parsed.data);
                }
              }}
              options={CrmEmailPermissionBasisSchema.options.map((option) => ({
                value: option,
                label: t("crm.audience.permission.basis." + option),
              }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-source"}>{t("crm.audience.permission.source")}</Label>
            <Input
              id={id + "-source"}
              value={source}
              maxLength={200}
              required
              placeholder={t("crm.audience.permission.sourcePlaceholder")}
              onChange={(event) => setSource(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-granted"}>
              {t("crm.audience.permission.grantedAt")} ({t("common.optional")})
            </Label>
            <Input
              id={id + "-granted"}
              type="date"
              value={grantedAt}
              onChange={(event) => setGrantedAt(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-reason"}>{t("crm.audience.permission.reason")}</Label>
            <Textarea
              id={id + "-reason"}
              value={reason}
              maxLength={500}
              required
              aria-describedby={id + "-reason-help"}
              onChange={(event) => setReason(event.target.value)}
            />
            <p id={id + "-reason-help"} className="text-xs text-muted-foreground">
              {t("crm.audience.permission.reasonHelp")}
            </p>
          </div>
          {save.isError && <ImportError error={save.error} />}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!ready || save.isPending}>
              {t(save.isPending ? "common.saving" : "common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

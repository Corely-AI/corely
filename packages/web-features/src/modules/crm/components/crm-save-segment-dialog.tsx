import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ListFilter } from "lucide-react";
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
import { CrmContactFilterSchema, type CrmContactFilterInput } from "@corely/contracts";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience, useRequestKey } from "../hooks/use-crm-audience";
import { ImportError } from "./crm-import-ui";

/** Saves the people list's current filter as a named segment. */
export function CrmSaveSegmentDialog({
  filter,
  total,
}: {
  filter: CrmContactFilterInput;
  total?: number;
}) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { key } = useCrmAudience();
  const requestKey = useRequestKey();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        filter: CrmContactFilterSchema.parse(filter),
      };
      return crmAudienceApi.createSegment({
        ...input,
        idempotencyKey: requestKey.get(JSON.stringify(input)),
      });
    },
    onSuccess: async (segment) => {
      requestKey.reset();
      setOpen(false);
      await client.invalidateQueries({ queryKey: key("segments") });
      navigate("/crm/segments/" + encodeURIComponent(segment.id));
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!save.isPending) {
          setOpen(next);
        }
      }}
    >
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <ListFilter className="size-4" aria-hidden="true" />
        {t("crm.segments.saveAs")}
      </Button>
      <DialogContent className="max-w-lg">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && !save.isPending) {
              save.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("crm.segments.saveAs")}</DialogTitle>
            <DialogDescription>
              {total === undefined
                ? t("crm.segments.saveHelp")
                : t("crm.segments.saveHelpCount", { count: total })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={id + "-name"}>{t("crm.segments.name")}</Label>
            <Input
              id={id + "-name"}
              value={name}
              maxLength={120}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-description"}>
              {t("crm.segments.description")} ({t("common.optional")})
            </Label>
            <Textarea
              id={id + "-description"}
              value={description}
              maxLength={500}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {save.isError && <ImportError error={save.error} />}
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              {t(save.isPending ? "common.saving" : "crm.segments.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

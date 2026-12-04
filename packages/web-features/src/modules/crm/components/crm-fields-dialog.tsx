import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmFieldTarget } from "@corely/contracts";
import { CrmCustomFields } from "./crm-custom-fields";
export function CrmFieldsDialog({ target, title }: { target: CrmFieldTarget; title: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        size="sm"
        className="min-h-11"
        variant="ghost"
        aria-label={t("common.customFields") + " — " + title}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        {t("common.customFields")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          onClick={(event) => event.stopPropagation()}
          className="max-h-[85svh] overflow-y-auto"
          closeLabel={t("common.close")}
        >
          <DialogHeader className="pr-10">
            <DialogTitle>{t("common.customFields")}</DialogTitle>
            <DialogDescription className="break-words">{title}</DialogDescription>
          </DialogHeader>
          {open && <CrmCustomFields target={target} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Label,
} from "@corely/ui";
import { purchasingApi } from "@/lib/purchasing-api";

export function VendorBillImportDialog({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const inputId = useId();
  const [file, setFile] = useState<File>();
  const [open, setOpen] = useState(false);
  const upload = useMutation({
    mutationFn: (selected: File) => purchasingApi.importVendorBill(selected, workspaceId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["vendorBills", workspaceId] }),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (upload.isPending) {
          return;
        }
        setOpen(next);
        if (!next) {
          setFile(undefined);
          upload.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Upload className="size-4" aria-hidden="true" />
          {t("purchasing.vendorBillImport.action")}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{t("purchasing.vendorBillImport.action")}</DialogTitle>
          <DialogDescription>{t("purchasing.vendorBillImport.description")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (file && !upload.isPending) {
              upload.mutate(file, {
                onSuccess: (bill) => navigate(`/purchasing/vendor-bills/${bill.id}`),
              });
            }
          }}
        >
          <div className="space-y-2">
            <Label htmlFor={inputId}>{t("purchasing.invoiceEmail.original")}</Label>
            <Input
              id={inputId}
              type="file"
              accept=".pdf,.jpeg,.jpg,.png,.xml"
              disabled={upload.isPending}
              required
              onChange={(event) => {
                setFile(event.currentTarget.files?.[0]);
                upload.reset();
              }}
            />
          </div>
          {upload.isError && (
            <p className="text-sm text-destructive" role="alert">
              {t("purchasing.vendorBillImport.failed")}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={upload.isPending}>
                {t("common.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!file || upload.isPending}>
              {t(
                upload.isPending
                  ? "purchasing.vendorBillImport.uploading"
                  : "purchasing.vendorBillImport.review"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

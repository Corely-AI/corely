import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Camera, Paperclip } from "lucide-react";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  ExpenseReceiptContentTypeSchema,
  type ExpenseReceiptDraft,
  type ExpenseReceiptContentType,
} from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { useTranslation } from "react-i18next";
import { expenseReceiptEmailApi } from "@corely/web-shared/lib/expense-receipt-email-api";

type Selection = { file: File; contentType: ExpenseReceiptContentType; key: string };

export function ReceiptCapture({
  onUploaded,
  workspaceId,
  canClaim,
  canUpload,
}: {
  onUploaded: (draft: ExpenseReceiptDraft) => void;
  workspaceId: string;
  canClaim: boolean;
  canUpload: boolean;
}) {
  const { t } = useTranslation();
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [invalidFile, setInvalidFile] = useState(false);

  useEffect(() => {
    if (!selected) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(selected.file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selected]);

  const upload = useMutation({
    mutationFn: async ({ file, contentType, key }: Selection) => {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      return expenseReceiptEmailApi.upload(workspaceId, {
        fileName: file.name,
        contentType,
        base64: dataUrl.slice(dataUrl.indexOf(",") + 1),
        idempotencyKey: key,
        companyCapture: true,
      });
    },
    onSuccess: onUploaded,
  });

  function select(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const contentType = ExpenseReceiptContentTypeSchema.safeParse(file.type);
    if (!contentType.success || !file.size || file.size > EXPENSE_RECEIPT_UPLOAD_MAX_BYTES) {
      setInvalidFile(true);
      return;
    }
    setInvalidFile(false);
    upload.reset();
    setSelected({ file, contentType: contentType.data, key: crypto.randomUUID() });
  }

  return (
    <Card>
      {canUpload && (
        <CardHeader>
          <CardTitle>{t("expenses.capture.title")}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={canUpload ? "space-y-4" : "pt-6"}>
        {canUpload && (
          <>
            <p className="text-sm">{t("expenses.capture.companyOnly")}</p>
            <input
              ref={camera}
              data-testid="company-receipt-camera"
              className="hidden"
              type="file"
              accept="image/jpeg,image/png"
              capture="environment"
              onChange={select}
            />
            <input
              ref={picker}
              data-testid="company-receipt-file"
              className="hidden"
              type="file"
              accept={ExpenseReceiptContentTypeSchema.options.join(",")}
              onChange={select}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={upload.isPending}
                onClick={() => camera.current?.click()}
              >
                <Camera className="size-4" aria-hidden="true" />
                {t("expenses.capture.camera")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={upload.isPending}
                onClick={() => picker.current?.click()}
              >
                <Paperclip className="size-4" aria-hidden="true" />
                {t(selected ? "expenses.capture.replace" : "expenses.capture.chooseFile")}
              </Button>
            </div>
            {invalidFile && <p role="alert">{t("expenses.capture.invalidFile")}</p>}
            {upload.isError && <p role="alert">{t("expenses.capture.uploadFailed")}</p>}
            {selected && (
              <div className="space-y-3 rounded-md border p-3">
                {previewUrl && selected.contentType !== "application/pdf" && (
                  <img
                    src={previewUrl}
                    alt={selected.file.name}
                    className="max-h-56 max-w-full object-contain"
                  />
                )}
                {previewUrl && selected.contentType === "application/pdf" && (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all underline"
                  >
                    {selected.file.name}
                  </a>
                )}
                <Button
                  type="button"
                  disabled={upload.isPending}
                  onClick={() => upload.mutate(selected)}
                >
                  {t(upload.isPending ? "common.saving" : "expenses.capture.upload")}
                </Button>
              </div>
            )}
          </>
        )}
        {canClaim && (
          <Button variant="link" className="h-auto whitespace-normal p-0 text-left" asChild>
            <Link to="/expenses/claims/new">{t("expenses.capture.personalLink")}</Link>
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { crmMailMergeFields, type CrmMailMergeField } from "@corely/contracts";

export const mergeToken = (field: CrmMailMergeField) => `{{${field}}}`;

/** Returns the text with the token inserted at the selection, and where the caret goes. */
export function insertAtSelection(value: string, token: string, start = value.length, end = start) {
  return { value: value.slice(0, start) + token + value.slice(end), caret: start + token.length };
}

/** Buttons that insert merge fields into the last message field the user edited. */
export function CrmMergeFieldHelper({
  target,
  onInsert,
}: {
  target: string;
  onInsert: (token: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
      <p className="text-sm font-medium" id="merge-fields-title">
        {t("crm.mailBatches.mergeFields")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("crm.mailBatches.mergeHelp", { target, example: "{{firstName|there}}" })}
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="merge-fields-title">
        {crmMailMergeFields.map((field) => (
          <Button
            key={field}
            type="button"
            variant="outline"
            size="sm"
            className="font-mono"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onInsert(mergeToken(field))}
          >
            {mergeToken(field)}
          </Button>
        ))}
      </div>
    </div>
  );
}

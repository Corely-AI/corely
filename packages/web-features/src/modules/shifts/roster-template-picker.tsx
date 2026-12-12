import { useState } from "react";
import { Button, Label } from "@corely/ui";
import type { ShiftTemplate } from "@corely/contracts";
import type { ShiftsCopy } from "./shifts-copy";

/** "Apply template" section of the roster detail; applying creates open draft shifts. */
export function RosterTemplatePicker({
  templates,
  busy,
  t,
  onApply,
}: {
  templates: ShiftTemplate[];
  busy: boolean;
  t: ShiftsCopy;
  onApply: (template: ShiftTemplate) => void;
}) {
  const [selected, setSelected] = useState("");
  const templateId = templates.some((template) => template.id === selected)
    ? selected
    : (templates[0]?.id ?? "");
  return (
    <section aria-labelledby="apply-template" className="space-y-2 rounded-md border p-3">
      <h2 id="apply-template" className="font-semibold">
        {t.applyTemplate}
      </h2>
      {templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noTemplates}</p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="grid gap-1">
            <Label htmlFor="template-select">{t.template}</Label>
            <select
              id="template-select"
              className="h-10 rounded-md border bg-background px-3"
              value={templateId}
              onChange={(event) => setSelected(event.target.value)}
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            disabled={busy || !templateId}
            onClick={() => {
              const template = templates.find((candidate) => candidate.id === templateId);
              if (template) {
                onApply(template);
              }
            }}
          >
            {t.applyTemplate}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t.applyHint}</p>
    </section>
  );
}

import { useId } from "react";
import type { PaidCoachingPolicy } from "@corely/contracts";
import { Checkbox, Input, Label } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

export interface ProgrammeSettingsDraft {
  enabled: boolean;
  sessionCount: string;
  intervalWeeks: string;
  clientAssistant: boolean;
}

type SavedSettings = Pick<PaidCoachingPolicy, "programme" | "clientAssistant">;

export function toProgrammeSettingsDraft(saved?: SavedSettings): ProgrammeSettingsDraft {
  return {
    enabled: Boolean(saved?.programme),
    sessionCount: String(saved?.programme?.sessionCount ?? 12),
    intervalWeeks: String(saved?.programme?.intervalWeeks ?? 1),
    clientAssistant: saved?.clientAssistant ?? false,
  };
}

export function toProgrammeSettings(draft: ProgrammeSettingsDraft): SavedSettings {
  return {
    programme: draft.enabled
      ? {
          sessionCount: Number(draft.sessionCount),
          intervalWeeks: Number(draft.intervalWeeks),
        }
      : undefined,
    clientAssistant: draft.clientAssistant || undefined,
  };
}

export function PaidCoachingProgrammeFields({
  draft,
  onChange,
}: {
  draft: ProgrammeSettingsDraft;
  onChange: (draft: ProgrammeSettingsDraft) => void;
}) {
  const copy = useUiCopy("ui.booking-paid-coaching-settings");
  const id = useId();
  return (
    <>
      <fieldset className="space-y-3 rounded-md border p-4">
        <legend className="px-1 text-sm font-medium">{copy("programme-title")}</legend>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={draft.enabled}
            onCheckedChange={(checked) => onChange({ ...draft, enabled: checked === true })}
          />
          {copy("programme-enabled")}
        </label>
        {draft.enabled && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor={id + "-count"}>{copy("programme-sessions")}</Label>
                <Input
                  id={id + "-count"}
                  type="number"
                  min={2}
                  max={52}
                  required
                  value={draft.sessionCount}
                  onChange={(event) => onChange({ ...draft, sessionCount: event.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor={id + "-interval"}>{copy("programme-interval")}</Label>
                <Input
                  id={id + "-interval"}
                  type="number"
                  min={1}
                  max={4}
                  required
                  value={draft.intervalWeeks}
                  onChange={(event) => onChange({ ...draft, intervalWeeks: event.target.value })}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">{copy("programme-help")}</p>
          </>
        )}
      </fieldset>
      <fieldset className="space-y-3 rounded-md border p-4">
        <legend className="px-1 text-sm font-medium">{copy("assistant-title")}</legend>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={draft.clientAssistant}
            onCheckedChange={(checked) => onChange({ ...draft, clientAssistant: checked === true })}
          />
          {copy("assistant-enabled")}
        </label>
        <p className="text-sm text-muted-foreground">{copy("assistant-help")}</p>
      </fieldset>
    </>
  );
}

import { useId } from "react";
import type { PaidCoachingDebrief } from "@corely/contracts";
import { Checkbox, Input, Label, Textarea } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import {
  templateToQuestionText,
  toQuestionnaireTemplate,
} from "@/modules/coaching-engagements/lib/questionnaire-draft";

export interface DebriefSettingsDraft {
  enabled: boolean;
  questions: string;
  delayMinutes: string;
  emailSubject: string;
  emailBody: string;
}

export function toDebriefSettingsDraft(saved?: PaidCoachingDebrief): DebriefSettingsDraft {
  return {
    enabled: Boolean(saved),
    questions: templateToQuestionText(saved?.template, "en"),
    delayMinutes: String(saved?.delayMinutes ?? 20),
    emailSubject: saved?.emailSubject ?? "Complete your coaching debrief",
    emailBody:
      saved?.emailBody ?? "Your session is complete. Please share your feedback and debrief notes.",
  };
}

export function toDebriefSettings(draft: DebriefSettingsDraft, saved?: PaidCoachingDebrief) {
  if (!draft.enabled) {
    return undefined;
  }
  const template =
    saved && draft.questions === templateToQuestionText(saved.template, "en")
      ? saved.template
      : toQuestionnaireTemplate("Coaching debrief", "en", draft.questions);
  return {
    template,
    delayMinutes: Number(draft.delayMinutes),
    emailSubject: draft.emailSubject,
    emailBody: draft.emailBody,
  };
}

export function PaidCoachingDebriefFields({
  draft,
  onChange,
}: {
  draft: DebriefSettingsDraft;
  onChange: (draft: DebriefSettingsDraft) => void;
}) {
  const copy = useUiCopy("ui.booking-paid-coaching-settings");
  const id = useId();
  return (
    <fieldset className="space-y-3 rounded-md border p-4">
      <legend className="px-1 text-sm font-medium">{copy("debrief-title")}</legend>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={draft.enabled}
          onCheckedChange={(checked) => onChange({ ...draft, enabled: checked === true })}
        />
        {copy("debrief-enabled")}
      </label>
      {draft.enabled && (
        <>
          <div className="space-y-2">
            <Label htmlFor={id + "-questions"}>{copy("debrief-questions")}</Label>
            <Textarea
              id={id + "-questions"}
              required
              maxLength={4000}
              value={draft.questions}
              onChange={(event) => onChange({ ...draft, questions: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-delay"}>{copy("debrief-delay")}</Label>
            <Input
              id={id + "-delay"}
              type="number"
              min={0}
              max={10080}
              required
              value={draft.delayMinutes}
              onChange={(event) => onChange({ ...draft, delayMinutes: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-subject"}>{copy("debrief-subject")}</Label>
            <Input
              id={id + "-subject"}
              required
              maxLength={200}
              value={draft.emailSubject}
              onChange={(event) => onChange({ ...draft, emailSubject: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id + "-body"}>{copy("debrief-body")}</Label>
            <Textarea
              id={id + "-body"}
              required
              maxLength={4000}
              value={draft.emailBody}
              onChange={(event) => onChange({ ...draft, emailBody: event.target.value })}
            />
          </div>
        </>
      )}
    </fieldset>
  );
}

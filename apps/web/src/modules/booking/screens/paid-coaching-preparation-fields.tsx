import { Checkbox, Input, Label, Textarea } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

export const prepDefaults = {
  enabled: false,
  templateTitle: "",
  questions: "",
  hoursBeforeSession: 24,
  emailSubject: "",
  emailBody: "",
  meetingUrl: "",
};

export function PaidCoachingPreparationFields({
  prepDraft,
  setPrepDraft,
  requiresMeetingUrl,
}: {
  prepDraft: typeof prepDefaults;
  setPrepDraft: (draft: typeof prepDefaults) => void;
  requiresMeetingUrl: boolean;
}) {
  const uiCopy = useUiCopy("ui.booking-paid-coaching-settings");
  return (
    <fieldset className="space-y-4 rounded-md border p-4">
      <legend className="px-1 text-sm font-medium">{uiCopy("prep-title")}</legend>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={prepDraft.enabled}
          onCheckedChange={(checked) => setPrepDraft({ ...prepDraft, enabled: checked === true })}
        />
        {uiCopy("prep-enable")}
      </label>
      {prepDraft.enabled ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="coaching-prep-title">{uiCopy("prep-questionnaire")}</Label>
            <Input
              id="coaching-prep-title"
              required
              value={prepDraft.templateTitle}
              onChange={(event) =>
                setPrepDraft({ ...prepDraft, templateTitle: event.target.value })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="coaching-prep-questions">{uiCopy("prep-questions")}</Label>
            <Textarea
              id="coaching-prep-questions"
              required
              value={prepDraft.questions}
              onChange={(event) => setPrepDraft({ ...prepDraft, questions: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="coaching-prep-hours">{uiCopy("prep-lead")}</Label>
            <Input
              id="coaching-prep-hours"
              required
              type="number"
              min={1}
              max={720}
              value={Number.isNaN(prepDraft.hoursBeforeSession) ? "" : prepDraft.hoursBeforeSession}
              onChange={(event) =>
                setPrepDraft({
                  ...prepDraft,
                  hoursBeforeSession: event.currentTarget.valueAsNumber,
                })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="coaching-prep-subject">{uiCopy("prep-subject")}</Label>
            <Input
              id="coaching-prep-subject"
              required
              maxLength={140}
              value={prepDraft.emailSubject}
              onChange={(event) => setPrepDraft({ ...prepDraft, emailSubject: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="coaching-prep-email">{uiCopy("prep-email")}</Label>
            <Textarea
              id="coaching-prep-email"
              required
              maxLength={3000}
              value={prepDraft.emailBody}
              onChange={(event) => setPrepDraft({ ...prepDraft, emailBody: event.target.value })}
            />
          </div>
          {requiresMeetingUrl && (
            <div className="space-y-2">
              <Label htmlFor="coaching-prep-meeting">{uiCopy("prep-meeting")}</Label>
              <Input
                id="coaching-prep-meeting"
                required
                type="url"
                maxLength={2048}
                value={prepDraft.meetingUrl}
                onChange={(event) => setPrepDraft({ ...prepDraft, meetingUrl: event.target.value })}
              />
            </div>
          )}
        </>
      ) : null}
    </fieldset>
  );
}

import { Button, Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import type { GuestMeeting } from "@corely/contracts";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";

export function GuestMeetingCard({ meeting }: { meeting: GuestMeeting }) {
  const copy = useUiCopy("ui.appointment-meeting");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy("meeting")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {meeting.status === "ready" ? (
          <Button asChild>
            <a href={meeting.joinUrl} target="_blank" rel="noreferrer noopener">
              {copy("join")}
            </a>
          </Button>
        ) : (
          <p role="status" className="text-sm">
            {copy(meeting.status)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

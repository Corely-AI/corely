import type { RosterPeriodView, ShiftsStaffOption } from "@corely/contracts";
import { PublishConfirmation } from "./publish-confirmation";
import { RosterBookingPanel } from "./roster-booking-panel";
import type { ShiftsCoverageClient } from "./coverage-client";
import type { ShiftsPublicationClient } from "./shifts-publication-client";

/** SHIFT-03 roster detail additions: booking panel and (while open) the publish confirmation. */
export function RosterPublicationSection({
  client,
  period,
  staff,
  locale,
  busy,
  publishing,
  onClosePublish,
  onPublish,
  coverage,
}: {
  client: ShiftsPublicationClient;
  /** SHIFT-02 coverage reads; when given, the confirmation warns about gaps. */
  coverage?: ShiftsCoverageClient;
  period: RosterPeriodView;
  staff: ShiftsStaffOption[];
  locale: string;
  busy: boolean;
  publishing: boolean;
  onClosePublish: () => void;
  onPublish: () => void;
}) {
  return (
    <>
      <RosterBookingPanel
        client={client}
        periodId={period.id}
        publishedVersion={period.publishedVersion}
        canPublish={period.access.canPublish}
        timezone={period.timezone}
        locale={locale}
      />
      {publishing && (
        <PublishConfirmation
          client={client}
          periodId={period.id}
          draftVersion={period.version}
          nextVersion={(period.publishedVersion ?? 0) + 1}
          staff={staff}
          locale={locale}
          busy={busy}
          onClose={onClosePublish}
          onConfirm={onPublish}
          coverage={coverage}
        />
      )}
    </>
  );
}

import { COACHING_EVENTS } from "@corely/contracts";
import type { ClockPort, IdGeneratorPort, OutboxPort, TransactionContext } from "@corely/kernel";
import type {
  CoachingEngagementRecord,
  CoachingEngagementRepositoryPort,
  CoachingSessionRecord,
} from "../../../../coaching-engagements/public";
import { resolveLocalizedText } from "../../../../coaching-engagements/domain/coaching-localization";

export const buildAbsoluteUrl = (baseUrl: string, path: string) =>
  new URL(path, baseUrl).toString();

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export const buildEmailMessage = (params: {
  heading: string;
  body: string[];
  ctaLabel?: string;
  ctaUrl?: string;
}) => {
  const html = [
    `<h2>${escapeHtml(params.heading)}</h2>`,
    ...params.body.map((line) => `<p>${escapeHtml(line)}</p>`),
    params.ctaLabel && params.ctaUrl
      ? `<p><a href="${escapeHtml(params.ctaUrl)}">${escapeHtml(params.ctaLabel)}</a></p>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  return {
    html,
    text: [
      ...params.body,
      params.ctaLabel && params.ctaUrl ? `${params.ctaLabel}: ${params.ctaUrl}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
};

export const buildLocalizedOfferTitle = (engagement: {
  locale: string;
  offer: { title: Record<string, string>; localeDefault: string };
}) =>
  resolveLocalizedText(engagement.offer.title, engagement.locale, engagement.offer.localeDefault);

export const maybeIssueMeetingLink = async (params: {
  baseUrl: string;
  configuredMeetingLink?: string;
  repo: Pick<
    CoachingEngagementRepositoryPort,
    "updateSession" | "updateEngagement" | "createTimelineEntry"
  >;
  outbox: OutboxPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  tenantId: string;
  workspaceId: string;
  correlationId?: string | null;
  engagement: CoachingEngagementRecord;
  session: CoachingSessionRecord;
  tx?: TransactionContext;
}) => {
  if (params.session.meetingLink) {
    return params.session.meetingLink;
  }

  const now = params.clock.now();
  const meetingLink =
    params.configuredMeetingLink ??
    buildAbsoluteUrl(params.baseUrl, `/coaching/public/session/${params.session.id}/join`);

  params.session.meetingProvider ??= params.configuredMeetingLink ? "external" : "corely-meet";
  params.session.meetingLink = meetingLink;
  params.session.meetingIssuedAt = now;
  params.session.updatedAt = now;
  params.engagement.status = "ready";
  params.engagement.updatedAt = now;

  await params.repo.updateSession(params.session, params.tx);
  await params.repo.updateEngagement(params.engagement, params.tx);
  await params.repo.createTimelineEntry(
    {
      id: params.idGenerator.newId(),
      tenantId: params.tenantId,
      workspaceId: params.workspaceId,
      engagementId: params.engagement.id,
      eventType: COACHING_EVENTS.MEETING_LINK_ISSUED,
      stateFrom: null,
      stateTo: "ready",
      actorUserId: null,
      metadata: { sessionId: params.session.id, meetingLink },
      occurredAt: now,
      createdAt: now,
    },
    params.tx
  );
  await params.outbox.enqueue(
    {
      tenantId: params.tenantId,
      eventType: COACHING_EVENTS.MEETING_LINK_ISSUED,
      correlationId: params.correlationId ?? undefined,
      payload: {
        workspaceId: params.workspaceId,
        engagementId: params.engagement.id,
        sessionId: params.session.id,
        meetingLink,
      },
    },
    params.tx
  );

  return meetingLink;
};

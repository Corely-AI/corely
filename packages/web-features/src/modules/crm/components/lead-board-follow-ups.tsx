import type { LeadDto, LeadBoardSignals } from "@corely/contracts";
import { useTranslation } from "react-i18next";
import { LeadBoard, type LeadMove } from "./lead-board";

export function followUpState(dueAt: string | null | undefined, now: Date) {
  if (!dueAt) return "unscheduled";
  const due = new Date(dueAt);
  if (due < now) return "overdue";
  return due.toDateString() === now.toDateString() ? "today" : "scheduled";
}

type Props = {
  leads: LeadDto[];
  signals: LeadBoardSignals | undefined;
  ownerNames: Map<string, string>;
  params: URLSearchParams;
  updateFilters: (changes: Record<string, string>) => void;
  showClosed: boolean;
  canMove: boolean;
  onMove: (move: LeadMove) => void;
  search: string;
};

export function LeadBoardFollowUps({
  leads,
  signals,
  ownerNames,
  params,
  updateFilters,
  ...board
}: Props) {
  const { t, i18n } = useTranslation();
  const copy = (key: string) => t("ui.crm-lead-board." + key);
  const now = new Date();
  const followUps = new Map(signals?.followUps.map(({ leadId, dueAt }) => [leadId, dueAt]));
  const contacts = new Map(
    signals?.outreach.flatMap((row) => (row.kind === "contact" ? [[row.leadId, row] as const] : []))
  );
  const replies = new Map(
    signals?.outreach.flatMap((row) =>
      row.kind === "reply" ? [[row.leadId, row.at] as const] : []
    )
  );
  const owners = [
    ...new Set(leads.flatMap((lead) => (lead.ownerUserId ? [lead.ownerUserId] : []))),
  ];
  const sources = [...new Set(leads.map((lead) => lead.source))];
  const owner = params.get("owner") ?? "";
  const source = params.get("source") ?? "";
  const overdue = params.get("overdue") === "1";
  const waiting = params.get("waiting") === "1";
  const ownerLabel = (id: string) => ownerNames.get(id) ?? copy("unknownOwner");
  const sourceLabel = (value: string) => copy("source_" + value);
  const awaitingReply = (lead: LeadDto) =>
    lead.status !== "DISQUALIFIED" &&
    lead.status !== "CONVERTED" &&
    contacts.get(lead.id)?.awaitingReply === true;
  const visible = leads.filter(
    (lead) =>
      (!owner || (owner === "unassigned" ? !lead.ownerUserId : owner === lead.ownerUserId)) &&
      (!source || lead.source === source) &&
      (!overdue || followUpState(followUps.get(lead.id), now) === "overdue") &&
      (!waiting || awaitingReply(lead))
  );
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const date = (value?: string | null) =>
    value ? format.format(new Date(value)) : copy("unavailable");

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className="block">{copy("owner")}</span>
          <select
            className="min-h-10 rounded-md border border-input bg-background px-2"
            value={owner}
            onChange={(event) => updateFilters({ owner: event.target.value })}
          >
            <option value="">{copy("allOwners")}</option>
            <option value="unassigned">{copy("unassigned")}</option>
            {owners.map((id) => (
              <option key={id} value={id}>
                {ownerLabel(id)}
              </option>
            ))}
            {owner && owner !== "unassigned" && !owners.includes(owner) && (
              <option value={owner}>{ownerLabel(owner)}</option>
            )}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">{copy("source")}</span>
          <select
            className="min-h-10 rounded-md border border-input bg-background px-2"
            value={source}
            onChange={(event) => updateFilters({ source: event.target.value })}
          >
            <option value="">{copy("allSources")}</option>
            {sources.map((value) => (
              <option key={value} value={value}>
                {sourceLabel(value)}
              </option>
            ))}
            {source && !sources.some((value) => value === source) && (
              <option value={source}>{sourceLabel(source)}</option>
            )}
          </select>
        </label>
        {[
          ["overdue", overdue],
          ["waiting", waiting],
        ].map(([key, checked]) => (
          <label key={String(key)} className="inline-flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={Boolean(checked)}
              onChange={(event) =>
                updateFilters({ [String(key)]: event.target.checked ? "1" : "" })
              }
            />
            {copy(String(key))}
          </label>
        ))}
        {(owner || source || overdue || waiting) && (
          <button
            type="button"
            className="min-h-10 text-sm underline"
            onClick={() => updateFilters({ owner: "", source: "", overdue: "", waiting: "" })}
          >
            {copy("clear")}
          </button>
        )}
      </div>
      <LeadBoard
        {...board}
        leads={visible}
        renderDetails={(lead) => {
          const contact = contacts.get(lead.id);
          const reply = replies.get(lead.id);
          const dueAt = followUps.get(lead.id);
          const state = followUpState(dueAt, now);
          const person = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
          return (
            <dl className="space-y-1 break-words text-xs text-muted-foreground">
              {person && (lead.title || lead.companyName) && (
                <div>
                  <dt className="sr-only">{copy("person")}</dt>
                  <dd>{person}</dd>
                </div>
              )}
              <div>
                <dt className="inline font-medium">{copy("owner")} </dt>
                <dd className="inline">
                  {lead.ownerUserId ? ownerLabel(lead.ownerUserId) : copy("unassigned")}
                </dd>
              </div>
              <div>
                <dt className="inline font-medium">{copy("source")} </dt>
                <dd className="inline">{sourceLabel(lead.source)}</dd>
              </div>
              <div>
                <dt className="inline font-medium">{copy("lastContact")} </dt>
                <dd className="inline">{date(contact?.at)}</dd>
              </div>
              <div>
                <dt className="inline font-medium">{copy("lastReply")} </dt>
                <dd className="inline">{date(reply)}</dd>
              </div>
              <div>
                <dt className="inline font-medium">{copy("followUp")} </dt>
                <dd
                  className={
                    state === "overdue"
                      ? "inline font-semibold text-danger"
                      : state === "today"
                        ? "inline font-semibold text-warning"
                        : "inline"
                  }
                >
                  {signals?.canReadFollowUps ? copy(state) : copy("unavailable")}
                  {dueAt && " · " + date(dueAt)}
                </dd>
              </div>
              <div>
                <dd>
                  {awaitingReply(lead)
                    ? copy("waiting")
                    : (!reply || (contact && reply < contact.at)) && copy("replyUnknown")}
                </dd>
              </div>
            </dl>
          );
        }}
      />
    </>
  );
}

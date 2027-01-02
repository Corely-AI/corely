import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Badge, Button, Input, Label, Textarea } from "@corely/ui";
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import {
  AgendaLinkSchema,
  TEAM_MEETINGS_LIMITS,
  type AddAgendaItem,
  type AgendaItemView,
  type AgendaLink,
  type TeamMeetingDetail,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  fill,
  needsReload,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import { FormFields, personName } from "./meeting-form";

/** Runs one command; a retry of the same signature reuses its idempotency key. */
export type RunMeetingCommand = (
  signature: unknown,
  send: (key: string) => Promise<TeamMeetingDetail>
) => Promise<boolean>;

const procedureRoute = "/knowledge/published/";
const selectClass = "h-10 w-full rounded-md border bg-background px-3";

interface ItemFormValues {
  title: string;
  ownerStaffId: string;
  notes: string;
  linkKind: "" | AgendaLink["kind"];
  /** A record id, or for a procedure the address of its published page. */
  linkRef: string;
}
interface ItemDraft {
  /** `null` for a new item. */
  itemId: string | null;
  baseline: ItemFormValues;
  values: ItemFormValues;
}

const blankItem: ItemFormValues = {
  title: "",
  ownerStaffId: "",
  notes: "",
  linkKind: "",
  linkRef: "",
};

function itemFormValues(item: AgendaItemView): ItemFormValues {
  const link = item.link?.status === "available" ? item.link : null;
  return {
    title: item.title,
    ownerStaffId: item.ownerStaffId ?? "",
    notes: item.notes ?? "",
    linkKind: link?.kind ?? "",
    linkRef: link?.id ?? "",
  };
}

/** Accepts a record id, or for a procedure the address of its published page in this app. */
export function parseAgendaLink(kind: AgendaLink["kind"], raw: string): AgendaLink | null {
  let id = raw.trim();
  if (kind === "procedure" && id.includes("/")) {
    try {
      const url = new URL(id, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith(procedureRoute)) {
        return null;
      }
      id = url.pathname.slice(procedureRoute.length).replace(/\/$/, "");
    } catch {
      return null;
    }
  }
  const link = AgendaLinkSchema.safeParse({ kind, id });
  return link.success ? link.data : null;
}

/** `null` when the values cannot be a valid agenda item. */
function itemFields(values: ItemFormValues): AddAgendaItem | null {
  const title = values.title.trim();
  const link = values.linkKind ? parseAgendaLink(values.linkKind, values.linkRef) : null;
  if (!title || (values.linkKind && !link)) {
    return null;
  }
  return {
    title,
    ownerStaffId: values.ownerStaffId || null,
    notes: values.notes.trim() || null,
    link,
  };
}

/**
 * The link as it is stored, to send back unchanged. `undefined` when the reader may not open the
 * linked record: its id is withheld, so the item cannot be saved without dropping the link.
 */
function storedLink(item: AgendaItemView): AgendaLink | null | undefined {
  if (!item.link) {
    return null;
  }
  return item.link.status === "available" ? { kind: item.link.kind, id: item.link.id } : undefined;
}

/** After the meeting changed: keep what the user edited, take the rest from the new record. */
function rebaseDraft(draft: ItemDraft, meeting: TeamMeetingDetail): ItemDraft | null {
  const attends = (staffId: string) =>
    !staffId || meeting.participants.some((person) => person.staffId === staffId);
  if (draft.itemId === null) {
    const canAdd = meeting.access.canEdit || meeting.access.canPropose;
    const ownerStaffId = attends(draft.values.ownerStaffId) ? draft.values.ownerStaffId : "";
    return canAdd ? { ...draft, values: { ...draft.values, ownerStaffId } } : null;
  }
  const item = meeting.agenda.find((entry) => entry.id === draft.itemId);
  if (!item || !item.canEdit || storedLink(item) === undefined) {
    return null;
  }
  const latest = itemFormValues(item);
  const values = { ...latest };
  const edited = (field: keyof ItemFormValues) => draft.values[field] !== draft.baseline[field];
  for (const field of ["title", "ownerStaffId", "notes"] as const) {
    if (edited(field)) {
      values[field] = draft.values[field];
    }
  }
  // An id means nothing without its kind: a link is kept or taken over as a whole.
  if (edited("linkKind") || edited("linkRef")) {
    values.linkKind = draft.values.linkKind;
    values.linkRef = draft.values.linkRef;
  }
  if (!attends(values.ownerStaffId)) {
    values.ownerStaffId = latest.ownerStaffId;
  }
  return { itemId: draft.itemId, baseline: latest, values };
}

/**
 * The ordered agenda. The organizer and meeting managers change it; other participants suggest
 * items, which wait for the organizer, and may change or withdraw their own suggestions.
 */
export function MeetingAgenda({
  t,
  client,
  meeting,
  busy,
  error,
  run,
  onReload,
  onClearError,
  records,
  hasRecords,
}: {
  t: TeamMeetingsCopy;
  client: TeamMeetingsClient;
  meeting: TeamMeetingDetail;
  busy: boolean;
  /** The failure of the last agenda command. */
  error: TeamMeetingsErrorKind | "";
  run: RunMeetingCommand;
  onReload: () => void;
  onClearError: () => void;
  /** What was recorded about an item: its decisions and the way to its follow-up tasks. */
  records?: (item: AgendaItemView) => ReactNode;
  /** An item with decisions or follow-up tasks stays on the agenda. */
  hasRecords?: (item: AgendaItemView) => boolean;
}) {
  const [draft, setDraft] = useState<ItemDraft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [removing, setRemoving] = useState<AgendaItemView | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [linkError, setLinkError] = useState("");
  const titleField = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<string | null>(null);
  const focusAfterMove = useRef<{ id: string; direction: "up" | "down" } | null>(null);
  const { canEdit, canPropose } = meeting.access;
  const items = meeting.agenda;
  const version = meeting.version;

  // A newer meeting (own command or reload) moves an open form onto that version.
  useEffect(() => {
    setDraft((current) => current && rebaseDraft(current, meeting));
    const moved = focusAfterMove.current;
    focusAfterMove.current = null;
    if (moved) {
      const row = document.getElementById(`agenda-item-${moved.id}`);
      const button = (direction: string) =>
        row?.querySelector<HTMLButtonElement>(`button[data-move="${direction}"]:not(:disabled)`);
      // At either end the pressed control is disabled, so focus stays on the item's other one.
      (button(moved.direction) ?? button(moved.direction === "up" ? "down" : "up"))?.focus();
    }
  }, [meeting]);

  // Opening a form moves the keyboard into it; closing it returns to the control that opened it.
  const draftKey = draft ? (draft.itemId ?? "new") : "";
  useEffect(() => {
    if (draftKey) {
      titleField.current?.focus();
      returnFocus.current = draftKey === "new" ? "agenda-add" : `agenda-edit-${draftKey}`;
    } else if (returnFocus.current) {
      document.getElementById(returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [draftKey]);

  function open(next: ItemDraft | null) {
    setInvalid(false);
    setAnnouncement("");
    onClearError();
    setDraft(next);
  }

  function edit(patch: Partial<ItemFormValues>) {
    setInvalid(false);
    if (error && !needsReload(error)) {
      onClearError();
    }
    setDraft((current) => current && { ...current, values: { ...current.values, ...patch } });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const fields = draft && itemFields(draft.values);
    setInvalid(!fields);
    if (!draft || !fields) {
      return;
    }
    const current = items.find((entry) => entry.id === draft.itemId);
    if (draft.itemId && !current) {
      return;
    }
    const saved = current
      ? run(["agenda.update", current.id, fields, version], (key) =>
          client.updateItem(
            meeting.id,
            current.id,
            { ...fields, done: current.done, expectedVersion: version },
            key
          )
        )
      : run(["agenda.add", fields], (key) => client.addItem(meeting.id, fields, key));
    if (await saved) {
      setDraft(null);
    }
  }

  function toggleDone(item: AgendaItemView) {
    // Left out when the reader may not open the linked record: the server then keeps the link.
    const link = storedLink(item);
    setAnnouncement("");
    void run(["agenda.done", item.id, !item.done, version], (key) =>
      client.updateItem(
        meeting.id,
        item.id,
        {
          title: item.title,
          ownerStaffId: item.ownerStaffId,
          notes: item.notes,
          ...(link === undefined ? {} : { link }),
          done: !item.done,
          expectedVersion: version,
        },
        key
      )
    );
  }

  async function move(index: number, direction: "up" | "down") {
    const target = direction === "up" ? index - 1 : index + 1;
    if (busy || target < 0 || target >= items.length) {
      return;
    }
    const itemIds = items.map((item) => item.id);
    [itemIds[index], itemIds[target]] = [itemIds[target], itemIds[index]];
    const moved = items[index];
    setAnnouncement("");
    focusAfterMove.current = { id: moved.id, direction };
    const reordered = await run(["agenda.order", itemIds, version], (key) =>
      client.reorderAgenda(meeting.id, { itemIds, expectedVersion: version }, key)
    );
    if (reordered) {
      setAnnouncement(
        fill(t.moved, { title: moved.title, position: target + 1, total: items.length })
      );
    } else {
      focusAfterMove.current = null;
    }
  }

  async function openDocument(documentId: string) {
    setLinkError("");
    try {
      const url = await client.documentUrl(documentId);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.click();
    } catch {
      setLinkError(documentId);
    }
  }

  const failure = error && (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{t[error]}</p>
      {needsReload(error) && (
        <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
          {t.reload}
        </Button>
      )}
    </div>
  );

  const form = draft && (
    <form
      aria-label={draft.itemId ? t.editItem : canEdit ? t.addItem : t.suggestItem}
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event) => void save(event)}
      noValidate
    >
      <FormFields saving={busy}>
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="agenda-item-title">{t.itemTitle}</Label>
          <Input
            id="agenda-item-title"
            ref={titleField}
            maxLength={TEAM_MEETINGS_LIMITS.itemTitleMax}
            value={draft.values.title}
            onChange={(event) => edit({ title: event.target.value })}
          />
        </div>
        <div className="grid content-start gap-1 sm:col-span-2">
          <Label htmlFor="agenda-item-owner">{t.itemOwner}</Label>
          <select
            id="agenda-item-owner"
            className={selectClass}
            aria-describedby="agenda-item-owner-hint"
            value={draft.values.ownerStaffId}
            onChange={(event) => edit({ ownerStaffId: event.target.value })}
          >
            <option value="">{t.noOwner}</option>
            {meeting.participants.map((person) => (
              <option key={person.staffId} value={person.staffId}>
                {personName(t, person)}
                {person.archived ? ` (${t.archived})` : ""}
              </option>
            ))}
          </select>
          <p id="agenda-item-owner-hint" className="text-xs text-muted-foreground">
            {t.itemOwnerHint}
          </p>
        </div>
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="agenda-item-notes">{t.itemNotes}</Label>
          <Textarea
            id="agenda-item-notes"
            maxLength={TEAM_MEETINGS_LIMITS.notesMax}
            value={draft.values.notes}
            onChange={(event) => edit({ notes: event.target.value })}
          />
        </div>
        <div className="grid content-start gap-1">
          <Label htmlFor="agenda-item-link-kind">{t.itemLink}</Label>
          <select
            id="agenda-item-link-kind"
            className={selectClass}
            value={draft.values.linkKind}
            onChange={(event) =>
              edit({ linkKind: event.target.value as ItemFormValues["linkKind"], linkRef: "" })
            }
          >
            <option value="">{t.linkNone}</option>
            <option value="procedure">{t.linkProcedure}</option>
            <option value="document">{t.linkDocument}</option>
          </select>
        </div>
        {draft.values.linkKind && (
          <div className="grid content-start gap-1">
            <Label htmlFor="agenda-item-link-ref">
              {draft.values.linkKind === "procedure" ? t.linkProcedureRef : t.linkDocumentRef}
            </Label>
            <Input
              id="agenda-item-link-ref"
              maxLength={500}
              aria-describedby="agenda-item-link-hint"
              value={draft.values.linkRef}
              onChange={(event) => edit({ linkRef: event.target.value })}
            />
            <p id="agenda-item-link-hint" className="text-xs text-muted-foreground">
              {draft.values.linkKind === "procedure" ? t.linkProcedureHint : t.linkDocumentHint}
            </p>
          </div>
        )}
        {!draft.itemId && !canEdit && (
          <p className="text-sm text-muted-foreground sm:col-span-2">{t.suggestHint}</p>
        )}
        {invalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {t.invalidItem}
          </p>
        ) : (
          failure && <div className="sm:col-span-2">{failure}</div>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {draft.itemId ? t.saveItem : canEdit ? t.addItem : t.suggestItem}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => open(null)}>
            {t.cancel}
          </Button>
        </div>
      </FormFields>
    </form>
  );

  return (
    <section aria-labelledby="meeting-agenda" className="max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="meeting-agenda" className="text-lg font-semibold">
          {t.agenda}
        </h2>
        {(canEdit || canPropose) && !draft && (
          <Button
            id="agenda-add"
            variant={canEdit ? "default" : "outline"}
            disabled={busy}
            onClick={() => open({ itemId: null, baseline: blankItem, values: blankItem })}
          >
            {canEdit ? t.addItem : t.suggestItem}
          </Button>
        )}
      </div>
      {!draft && failure}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {items.length === 0 && !draft && (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          {canEdit ? t.agendaEmptyOrganizer : t.agendaEmpty}
        </p>
      )}
      {items.length > 0 && (
        <ol className="space-y-3">
          {items.map((item, index) => {
            const locked = storedLink(item) === undefined;
            const kept = Boolean(hasRecords?.(item));
            const link = item.link;
            const label = (action: string) => `${action}: ${item.title}`;
            return (
              <li key={item.id} id={`agenda-item-${item.id}`} className="rounded-lg border p-4">
                {draft?.itemId === item.id ? (
                  form
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                      <span className="text-sm text-muted-foreground" aria-hidden="true">
                        {index + 1}.
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3
                          className={`break-words font-medium ${
                            item.done ? "text-muted-foreground line-through" : ""
                          }`}
                        >
                          {item.title}
                        </h3>
                        <div className="flex flex-wrap gap-1">
                          {item.state === "PROPOSED" && (
                            <Badge variant="secondary">
                              {item.addedBy
                                ? fill(t.suggestedBy, { name: personName(t, item.addedBy) })
                                : t.suggested}
                            </Badge>
                          )}
                          {item.done && <Badge variant="outline">{t.done}</Badge>}
                        </div>
                        {item.owner && (
                          <p className="text-sm text-muted-foreground">
                            {fill(t.ledBy, { name: personName(t, item.owner) })}
                            {item.owner.archived ? ` (${t.archived})` : ""}
                          </p>
                        )}
                        {item.notes && (
                          <p className="whitespace-pre-wrap break-words text-sm">{item.notes}</p>
                        )}
                        {link?.status === "unavailable" && (
                          <p className="text-sm text-muted-foreground">
                            {link.kind === "procedure"
                              ? t.linkUnavailableProcedure
                              : t.linkUnavailableDocument}
                          </p>
                        )}
                        {link?.status === "available" &&
                          (link.kind === "procedure" ? (
                            <Link
                              className="break-words text-sm text-primary underline"
                              to={`${procedureRoute}${encodeURIComponent(link.id)}`}
                            >
                              {fill(t.openProcedure, {
                                title: link.title || t.untitledProcedure,
                              })}
                            </Link>
                          ) : (
                            <LinkedDocument
                              label={fill(t.openDocument, {
                                title: link.title || t.untitledDocument,
                              })}
                              failed={linkError === link.id ? t.documentFailed : ""}
                              onOpen={() => void openDocument(link.id)}
                            />
                          ))}
                      </div>
                      {canEdit && items.length > 1 && (
                        <div className="flex gap-1">
                          {(["up", "down"] as const).map((direction) => {
                            const Icon = direction === "up" ? ArrowUp : ArrowDown;
                            const atEnd =
                              direction === "up" ? index === 0 : index + 1 === items.length;
                            return (
                              <Button
                                key={direction}
                                type="button"
                                variant="outline"
                                size="icon"
                                data-move={direction}
                                aria-label={label(direction === "up" ? t.moveUp : t.moveDown)}
                                // Stays focusable while a move is saved, so the keyboard keeps its place.
                                aria-disabled={busy || undefined}
                                disabled={atEnd}
                                onClick={() => void move(index, direction)}
                              >
                                <Icon className="size-4" aria-hidden="true" />
                              </Button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    {(item.canEdit || canEdit) && (
                      <div className="flex flex-wrap gap-2">
                        {canEdit && item.state === "PROPOSED" && (
                          <Button
                            size="sm"
                            disabled={busy}
                            aria-label={label(t.accept)}
                            onClick={() => {
                              setAnnouncement("");
                              void run(["agenda.accept", item.id, version], (key) =>
                                client.acceptItem(meeting.id, item.id, version, key)
                              );
                            }}
                          >
                            {t.accept}
                          </Button>
                        )}
                        {item.canEdit && item.state === "ACCEPTED" && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            aria-label={label(item.done ? t.markOpen : t.markDone)}
                            onClick={() => toggleDone(item)}
                          >
                            {item.done ? t.markOpen : t.markDone}
                          </Button>
                        )}
                        {item.canEdit && !locked && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            id={`agenda-edit-${item.id}`}
                            aria-label={label(t.edit)}
                            onClick={() => {
                              const values = itemFormValues(item);
                              open({ itemId: item.id, baseline: values, values });
                            }}
                          >
                            {t.edit}
                          </Button>
                        )}
                        {item.canEdit && !kept && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            aria-label={label(canEdit ? t.remove : t.withdraw)}
                            onClick={() => setRemoving(item)}
                          >
                            {canEdit ? t.remove : t.withdraw}
                          </Button>
                        )}
                      </div>
                    )}
                    {item.canEdit && locked && (
                      <p className="text-xs text-muted-foreground">{t.lockedByLink}</p>
                    )}
                    {item.canEdit && kept && (
                      <p className="text-xs text-muted-foreground">{t.itemHasRecordsHint}</p>
                    )}
                  </div>
                )}
                {records && <div className="mt-3 empty:hidden">{records(item)}</div>}
              </li>
            );
          })}
        </ol>
      )}
      {draft?.itemId === null && <div className="rounded-lg border p-4">{form}</div>}
      <ConfirmDeleteDialog
        trigger={null}
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={canEdit ? t.removeItemTitle : t.withdrawItemTitle}
        description={fill(t.removeItemConfirm, { title: removing?.title ?? "" })}
        confirmLabel={canEdit ? t.remove : t.withdraw}
        cancelLabel={t.cancel}
        isLoading={busy}
        onConfirm={() => {
          const item = removing;
          setRemoving(null);
          setAnnouncement("");
          if (item) {
            void run(["agenda.remove", item.id, version], (key) =>
              client.removeItem(meeting.id, item.id, version, key)
            );
          }
        }}
      />
    </section>
  );
}

function LinkedDocument({
  label,
  failed,
  onOpen,
}: {
  label: string;
  failed: string;
  onOpen: () => void;
}) {
  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="link"
        className="h-auto whitespace-normal break-words p-0 text-left"
        onClick={onOpen}
      >
        {label}
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}
    </div>
  );
}

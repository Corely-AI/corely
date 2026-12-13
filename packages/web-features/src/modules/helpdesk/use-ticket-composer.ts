import { useRef, useState } from "react";
import {
  SUPPORT_MESSAGE_MAX_DRAFT_SOURCES,
  SUPPORT_MESSAGE_MAX_LENGTH,
  type PostSupportMessage,
  type SupportMessageVisibility,
} from "@corely/contracts";

type DraftSources = NonNullable<PostSupportMessage["draftSources"]>;

/**
 * Reply composer state. It remembers whether the text started from an assistant draft so the
 * reply can report `USED` (sent unchanged) or `EDITED`; nothing here sends anything.
 */
export function useTicketComposer() {
  const [body, setBodyState] = useState("");
  const [visibility, setVisibility] = useState<SupportMessageVisibility>("REPLY");
  const [draft, setDraft] = useState<{ text: string; sources: DraftSources } | null>(null);
  // The same text and visibility always retry with the same key.
  const retry = useRef<{ signature: string; key: string }>();

  const latest = useRef({ body, visibility });
  latest.current = { body, visibility };

  function setBody(value: string) {
    setBodyState(value);
    if (!value.trim()) {
      setDraft(null);
    }
  }

  /** Puts draft text into the composer for review. An existing text is kept above it. */
  function insertDraft(text: string, sources: DraftSources): boolean {
    const combined = body.trim() ? `${body.trimEnd()}\n\n${text}` : text;
    const allSources = [
      ...new Map(
        [...(draft?.sources ?? []), ...sources].map((source) => [JSON.stringify(source), source])
      ).values(),
    ];
    if (
      combined.trim().length > SUPPORT_MESSAGE_MAX_LENGTH ||
      allSources.length > SUPPORT_MESSAGE_MAX_DRAFT_SOURCES
    ) {
      return false;
    }
    setBodyState(combined);
    setDraft({ text, sources: allSources });
    return true;
  }

  function message(): PostSupportMessage {
    const trimmed = body.trim();
    const draftSources = visibility === "REPLY" ? draft?.sources : undefined;
    const signature = JSON.stringify([visibility, trimmed, draftSources]);
    if (retry.current?.signature !== signature) {
      retry.current = { signature, key: crypto.randomUUID() };
    }
    return {
      visibility,
      body: trimmed,
      idempotencyKey: retry.current.key,
      ...(draft !== null && visibility === "REPLY"
        ? {
            draftOutcome: trimmed === draft.text.trim() ? ("USED" as const) : ("EDITED" as const),
            draftSources: draft.sources,
          }
        : {}),
    };
  }

  /**
   * Clears what was sent. Anything written or switched while the request ran is kept as it is,
   * so a follow-up internal note can never turn into a reply to the requester.
   */
  function sent(message: PostSupportMessage) {
    retry.current = undefined;
    const now = latest.current;
    if (now.body.trim() !== message.body || now.visibility !== message.visibility) {
      return;
    }
    setBodyState("");
    setDraft(null);
    setVisibility("REPLY");
  }

  return {
    body,
    visibility,
    fromDraft: draft !== null,
    setBody,
    setVisibility,
    insertDraft,
    message,
    sent,
  };
}
export type TicketComposer = ReturnType<typeof useTicketComposer>;

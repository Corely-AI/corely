import { useRef, useState } from "react";
import type { PostSupportMessage, SupportMessageVisibility } from "@corely/contracts";

/**
 * Reply composer state. It remembers whether the text started from an assistant draft so the
 * reply can report `USED` (sent unchanged) or `EDITED`; nothing here sends anything.
 */
export function useTicketComposer() {
  const [body, setBodyState] = useState("");
  const [visibility, setVisibility] = useState<SupportMessageVisibility>("REPLY");
  const [draft, setDraft] = useState<string | null>(null);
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
  function insertDraft(text: string) {
    setBodyState((current) => (current.trim() ? `${current.trimEnd()}\n\n${text}` : text));
    setDraft(text);
  }

  function message(): PostSupportMessage {
    const trimmed = body.trim();
    const signature = JSON.stringify([visibility, trimmed]);
    if (retry.current?.signature !== signature) {
      retry.current = { signature, key: crypto.randomUUID() };
    }
    return {
      visibility,
      body: trimmed,
      idempotencyKey: retry.current.key,
      ...(draft !== null && visibility === "REPLY"
        ? { draftOutcome: trimmed === draft.trim() ? ("USED" as const) : ("EDITED" as const) }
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

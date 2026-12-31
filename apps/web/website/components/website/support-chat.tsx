"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CustomerThreadListSchema,
  CustomerThreadPageSchema,
  SupportAttachmentDownloadSchema,
  WebsiteSupportChatStatusSchema,
  type CustomerChannelMessageInput,
} from "@corely/contracts";
import { Button } from "@website/components/ui/button";
import { type z } from "zod";

type Threads = z.infer<typeof CustomerThreadListSchema>;
type Page = z.infer<typeof CustomerThreadPageSchema>;

async function post(siteId: string, locale: string, command: object) {
  const response = await fetch("/api/support-chat", {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ siteId, locale, path: window.location.pathname, ...command }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(String(response.status));
  }
  return response.json();
}

export function WebsiteSupportChat({ siteId, locale }: { siteId: string; locale: string }) {
  const [available, setAvailable] = useState(false);
  const [returning, setReturning] = useState(false);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [threads, setThreads] = useState<Threads>();
  const [conversation, setConversation] = useState<Page>();
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<File>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{
    message: CustomerChannelMessageInput;
    threadId?: string;
    screenshotName?: string;
  }>();
  const launcher = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void post(siteId, locale, { action: "status" })
      .then((raw) => {
        const state = WebsiteSupportChatStatusSchema.parse(raw);
        if (active) {
          setAvailable(state.accepting);
          setReturning(state.returning);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [siteId, locale]);

  const clearAttachment = useCallback(() => {
    setAttachment(undefined);
    if (file.current) {
      file.current.value = "";
    }
  }, []);
  const close = useCallback(() => {
    clearAttachment();
    setOpen(false);
    launcher.current?.focus();
  }, [clearAttachment]);

  useEffect(() => {
    if (!open) {
      return;
    }
    title.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open, close]);

  const act = async (operation: () => Promise<void>) => {
    setLoading(true);
    setError("");
    try {
      await operation();
    } catch (caught) {
      if (caught instanceof Error && caught.message === "409") {
        const status = await post(siteId, locale, { action: "status" })
          .then((raw) => WebsiteSupportChatStatusSchema.parse(raw))
          .catch(() => undefined);
        if (status) {
          setAvailable(status.accepting);
        }
        setError(
          status?.accepting === false
            ? "Support intake is paused. Your draft is still here."
            : "The conversation could not accept this message. Refresh and retry."
        );
      } else if (caught instanceof Error && caught.message === "422") {
        setPending(undefined);
        clearAttachment();
        setError(
          "This conversation has reached its screenshot limit. You can send your message without a screenshot."
        );
      } else if (caught instanceof Error && caught.message === "403") {
        setError(
          "Your support session has expired. Open support again to start a new conversation."
        );
        setReturning(false);
        setConversation(undefined);
        setThreads(undefined);
        setPending(undefined);
        clearAttachment();
      } else if (caught instanceof Error && caught.message === "429") {
        setError("Too many messages. Wait a minute before retrying.");
      } else if (caught instanceof Error && ["400", "413", "415"].includes(caught.message)) {
        setPending(undefined);
        setError("Check the message and screenshot, then try again.");
      } else {
        setError("Support is temporarily unavailable. Try again when you're connected.");
      }
    } finally {
      setLoading(false);
    }
  };

  const loadThread = async (threadId: string, after?: number) => {
    const result = CustomerThreadPageSchema.parse(
      await post(siteId, locale, {
        action: "read",
        threadId,
        page: { after },
      })
    );
    setConversation((current) =>
      after !== undefined && current?.thread.id === result.thread.id
        ? { ...result, messages: [...current.messages, ...result.messages] }
        : result
    );
  };

  const refreshStatus = async () => {
    const state = WebsiteSupportChatStatusSchema.parse(
      await post(siteId, locale, { action: "status" })
    );
    setAvailable(state.accepting);
    setReturning(state.returning);
  };
  const loadList = async (after?: number) => {
    const result = CustomerThreadListSchema.parse(
      await post(siteId, locale, { action: "list", page: { after } })
    );
    setThreads((current) =>
      after === undefined
        ? result
        : {
            ...result,
            threads: [...(current?.threads ?? []), ...result.threads],
          }
    );
  };
  const begin = () => {
    if (loading) {
      return;
    }
    setOpen(true);
    void act(async () => {
      const status = WebsiteSupportChatStatusSchema.parse(
        await post(siteId, locale, { action: "open" })
      );
      setReturning(status.returning);
      setAvailable(status.accepting);
      await loadList();
    });
  };

  const send = () =>
    void act(async () => {
      let queued = pending;
      if (!queued) {
        let screenshot: CustomerChannelMessageInput["screenshot"];
        if (attachment && (attachment.type === "image/png" || attachment.type === "image/jpeg")) {
          const content = new Uint8Array(await attachment.arrayBuffer());
          let binary = "";
          for (const byte of content) {
            binary += String.fromCharCode(byte);
          }
          screenshot = { contentType: attachment.type, base64: btoa(binary) };
        }
        queued = {
          threadId: conversation?.thread.id,
          screenshotName: screenshot ? attachment?.name : undefined,
          message: {
            idempotencyKey: crypto.randomUUID(),
            body: text,
            ...(screenshot ? { screenshot } : {}),
          },
        };
        setPending(queued);
      }
      const result = await post(
        siteId,
        locale,
        queued.threadId
          ? { action: "follow-up", threadId: queued.threadId, message: queued.message }
          : { action: "start", message: queued.message }
      );
      setConversation(CustomerThreadPageSchema.parse(result));
      setPending(undefined);
      setText("");
      clearAttachment();
      if (!available) {
        await refreshStatus();
      }
    });

  if (!available && !returning && !open) {
    return null;
  }
  return (
    <aside className="fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] flex-col items-end gap-2">
      {open && (
        <section
          aria-labelledby="website-support-title"
          className="grid max-h-[calc(100dvh-5rem)] w-96 max-w-full gap-3 overflow-y-auto rounded-lg border bg-background p-4 text-foreground shadow-lg"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="website-support-title"
              ref={title}
              tabIndex={-1}
              className="text-lg font-semibold"
            >
              Customer support
            </h2>
            <Button type="button" variant="ghost" onClick={close}>
              Close
            </Button>
          </div>
          <p className="text-sm">Leave us a question and return here for a reply.</p>
          {!available && !error && (
            <p role="status">New messages are paused. You can still read your conversations.</p>
          )}
          {error && <p role="alert">{error}</p>}
          {loading && <p role="status">Loading support…</p>}
          {!returning && !loading && <Button onClick={begin}>Open support</Button>}
          {conversation ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  type="button"
                  disabled={loading || Boolean(pending)}
                  onClick={() =>
                    void act(async () => {
                      clearAttachment();
                      setConversation(undefined);
                      await loadList();
                    })
                  }
                >
                  Conversations
                </Button>
                <Button
                  variant="outline"
                  type="button"
                  disabled={loading}
                  onClick={() =>
                    void act(async () => {
                      await loadThread(conversation.thread.id);
                      await refreshStatus();
                    })
                  }
                >
                  Refresh replies
                </Button>
              </div>
              <ol className="grid gap-2 overflow-wrap-anywhere" aria-label="Conversation messages">
                {conversation.messages.map((message) => (
                  <li
                    key={message.id}
                    className="rounded border p-2 text-sm [overflow-wrap:anywhere]"
                  >
                    <strong>{message.direction === "INBOUND" ? "You" : "Support"}</strong>
                    <p className="whitespace-pre-wrap">
                      {message.state === "VISIBLE"
                        ? message.body
                        : message.state === "PENDING_REVIEW"
                          ? "This message is waiting for review."
                          : "This message was not accepted."}
                    </p>
                    {message.screenshotId && (
                      <Button
                        variant="link"
                        className="p-0"
                        type="button"
                        onClick={() =>
                          void act(async () => {
                            const { url } = SupportAttachmentDownloadSchema.parse(
                              await post(siteId, locale, {
                                action: "screenshot",
                                threadId: conversation.thread.id,
                                attachmentId: message.screenshotId,
                              })
                            );
                            window.location.assign(url);
                          })
                        }
                      >
                        Open screenshot
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
              {conversation.nextAfter !== null && (
                <Button
                  variant="outline"
                  disabled={loading}
                  onClick={() =>
                    void act(() =>
                      loadThread(conversation.thread.id, conversation.nextAfter ?? undefined)
                    )
                  }
                >
                  More messages
                </Button>
              )}
            </>
          ) : (
            returning && (
              <div className="grid gap-2">
                {!threads && !loading && (
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => void act(() => loadList())}
                  >
                    Retry loading conversations
                  </Button>
                )}
                {threads?.threads.map((thread, index) => (
                  <Button
                    variant="outline"
                    key={thread.id}
                    disabled={loading || Boolean(pending)}
                    onClick={() =>
                      void act(async () => {
                        await loadThread(thread.id);
                        clearAttachment();
                      })
                    }
                  >
                    Conversation {index + 1} · {thread.status === "OPEN" ? "Open" : "Resolved"}
                  </Button>
                ))}
                {threads?.nextAfter !== null && threads?.nextAfter !== undefined && (
                  <Button
                    variant="outline"
                    disabled={loading}
                    onClick={() => void act(() => loadList(threads.nextAfter ?? undefined))}
                  >
                    More conversations
                  </Button>
                )}
                {threads && threads.threads.length > 0 && (
                  <p className="text-sm">Use the form to start another conversation.</p>
                )}
              </div>
            )
          )}
          {returning && (available || pending) && (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <label htmlFor="website-support-message">Your message</label>
              <textarea
                className="min-h-24 rounded border bg-background p-2"
                id="website-support-message"
                required
                maxLength={4000}
                value={text}
                readOnly={Boolean(pending)}
                onChange={(event) => setText(event.target.value)}
              />
              <label htmlFor="website-support-screenshot" className="text-sm">
                Screenshot (PNG or JPEG, up to 192 KB)
              </label>
              <input
                ref={file}
                className="w-full text-sm"
                id="website-support-screenshot"
                type="file"
                accept="image/png,image/jpeg"
                disabled={loading || Boolean(pending)}
                onChange={(event) => {
                  const chosen = event.currentTarget.files?.[0];
                  if (
                    chosen &&
                    (chosen.size > 196_608 || !["image/png", "image/jpeg"].includes(chosen.type))
                  ) {
                    setError("Choose a PNG or JPEG up to 192 KB.");
                    event.currentTarget.value = "";
                    setAttachment(undefined);
                  } else {
                    setError("");
                    setAttachment(chosen);
                  }
                }}
              />
              {pending?.screenshotName && (
                <p className="text-sm break-all">
                  Screenshot queued for retry: {pending.screenshotName}
                </p>
              )}
              {attachment && !pending && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={clearAttachment}
                  disabled={loading}
                >
                  Remove screenshot
                </Button>
              )}
              <Button type="submit" disabled={loading || !text.trim()}>
                {pending ? "Retry message" : "Send message"}
              </Button>
            </form>
          )}
        </section>
      )}
      <Button
        ref={launcher}
        type="button"
        onClick={open ? close : begin}
        aria-expanded={open}
        aria-disabled={!open && loading}
      >
        {open ? "Hide support" : "Contact support"}
      </Button>
    </aside>
  );
}

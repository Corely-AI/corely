import { createContext, useContext, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@corely/ui";
import { HiringCommandSchema, type HiringCommand, type HiringRegister } from "@corely/contracts";
import { denied, statusOf, type HiringClient } from "./hiring-client";
import type messages from "./hiring-copy.json";

export type HiringCopy = typeof messages.en;
interface HiringContextValue {
  register: HiringRegister;
  client: HiringClient;
  locale: string;
  t: HiringCopy;
  refresh: () => Promise<unknown>;
  revoke: () => void;
}
export const HiringContext = createContext<HiringContextValue | null>(null);
export function useHiring() {
  const value = useContext(HiringContext);
  if (!value) {
    throw new Error("Missing Hiring context");
  }
  return value;
}

export function useHiringCommand() {
  const { client, t, refresh, revoke } = useHiring();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const retry = useRef<{ body: string; key: string }>();
  const pending = useRef<AbortController>();
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(input: HiringCommand) {
    if (pending.current) {
      return;
    }
    const parsed = HiringCommandSchema.safeParse(input);
    if (!parsed.success) {
      setError(t.invalid);
      return;
    }
    const body = JSON.stringify(parsed.data);
    if (retry.current?.body !== body) {
      retry.current = { body, key: crypto.randomUUID() };
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const result = await client.command(body, retry.current.key, controller.signal);
      retry.current = undefined;
      if (controller.signal.aborted) {
        return;
      }
      toast.success(t.saved);
      if (input.type !== "createOpening" && input.type !== "editOpening") {
        await refresh();
      }
      if (!controller.signal.aborted) {
        return result;
      }
    } catch (reason) {
      if (controller.signal.aborted) {
        return;
      }
      if (denied(reason)) {
        revoke();
        return;
      }
      const status = statusOf(reason);
      const message =
        status === 409
          ? input.type === "addCandidate"
            ? t.duplicate
            : t.stale
          : [400, 422].includes(status)
            ? t.invalid
            : t.error;
      setError(message);
      toast.error(message);
      if (status === 409) {
        await refresh();
      }
    } finally {
      pending.current = undefined;
      setBusy(false);
    }
  }
  return {
    submit,
    busy,
    reset: () => setError(""),
    feedback: error ? (
      <div role="alert" className="text-sm text-destructive">
        {error}
        {error === t.stale && (
          <Button variant="link" type="button" onClick={() => void refresh()}>
            {t.reload}
          </Button>
        )}
      </div>
    ) : null,
  };
}

export const selectClass =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";
export function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
export function memberName(register: HiringRegister, id: string, t: HiringCopy) {
  return register.members.find((m) => m.id === id)?.name ?? t.unavailable;
}

import { useEffect, useRef, useState } from "react";
import { errorKind, type InitiativesErrorKind } from "./initiatives-copy";

/**
 * Runs one command at a time. Retrying the same command with the same input reuses its
 * idempotency key, and results that arrive after the component is gone are dropped.
 */
export function useCommand(onAccessLost: (kind: "denied" | "notFound") => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<InitiativesErrorKind | "">("");
  const keys = useRef(new Map<string, string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function run<T>(
    command: unknown,
    send: (key: string) => Promise<T>,
    done: (result: T) => void
  ) {
    const signature = JSON.stringify(command);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      const result = await send(key);
      keys.current.delete(signature);
      if (alive.current) {
        done(result);
      }
    } catch (failure: unknown) {
      if (alive.current) {
        const kind = errorKind(failure);
        if (kind === "denied" || kind === "notFound") {
          onAccessLost(kind);
        } else {
          setError(kind);
        }
      }
    } finally {
      if (alive.current) {
        setBusy(false);
      }
    }
  }
  return { busy, error, clearError: () => setError(""), run };
}

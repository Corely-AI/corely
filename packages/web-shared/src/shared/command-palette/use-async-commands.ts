import { useCallback, useEffect, useState } from "react";
import type { Command } from "./types";
export type CommandLoader = (query: string, signal: AbortSignal) => Promise<Command[]>;
export function useAsyncCommands(
  open: boolean,
  query: string,
  namespace: string,
  load?: CommandLoader
) {
  const scope = JSON.stringify([namespace, query]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    scope: string;
    commands: Command[];
    loading: boolean;
    error: boolean;
  }>({ scope: "", commands: [], loading: false, error: false });
  const enabled = open && !!load && query.trim().length >= 2;
  useEffect(() => {
    if (!enabled || !load) {
      return;
    }
    const controller = new AbortController();
    setState({ scope, commands: [], loading: true, error: false });
    const timer = setTimeout(() => {
      void load(query.trim(), controller.signal)
        .then((commands) => {
          if (!controller.signal.aborted) {
            setState({
              scope,
              commands: commands
                .slice(0, 30)
                .map((command) => ({ ...command, persistRecent: false })),
              loading: false,
              error: false,
            });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setState({ scope, commands: [], loading: false, error: true });
          }
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, load, scope, query, attempt]);
  const current = enabled && state.scope === scope;
  return {
    commands: current ? state.commands : [],
    loading: enabled && (!current || state.loading),
    error: current && state.error,
    refresh: useCallback(() => setAttempt((value) => value + 1), []),
    reset: useCallback(
      () => setState({ scope: "", commands: [], loading: false, error: false }),
      []
    ),
    fail: () => setState({ scope, commands: [], loading: false, error: true }),
  };
}

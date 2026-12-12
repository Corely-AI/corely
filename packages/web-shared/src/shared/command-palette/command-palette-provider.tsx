import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandRegistry } from "./command-registry";
import { buildCommandSections, getRecentCommandIds, rankCommands } from "./match";
import { CommandPaletteDialog, type CommandPaletteLabels } from "./command-palette-dialog";
import { loadRecents, recordUse } from "./recents-storage";
import type { Command, CommandContext } from "./types";
import { useAsyncCommands, type CommandLoader } from "./use-async-commands";

interface CommandPaletteProviderProps {
  labels?: CommandPaletteLabels;
  children: React.ReactNode;
  commandContext: Omit<CommandContext, "closePalette">;
  initialCommands?: Command[];
  initialNamespace?: string;
  loadCommands?: CommandLoader;
}

export interface CommandPaletteContextValue {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
  setCommands: (commands: Command[]) => void;
  setNamespace: (namespace: string) => void;
}

const DEFAULT_NAMESPACE = "anon:default";

const resolveNamespace = (namespace?: string): string => {
  const normalized = namespace?.trim();
  if (!normalized) {
    return DEFAULT_NAMESPACE;
  }

  return normalized;
};

export const CommandPaletteContext = createContext<CommandPaletteContextValue | undefined>(
  undefined
);

export const CommandPaletteProvider = ({
  children,
  labels,
  commandContext,
  initialCommands = [],
  initialNamespace = DEFAULT_NAMESPACE,
  loadCommands,
}: CommandPaletteProviderProps) => {
  const registryRef = useRef(new CommandRegistry(initialCommands));
  const [commands, setInternalCommands] = useState<Command[]>(() =>
    registryRef.current.getCommands()
  );
  const [namespace, setInternalNamespace] = useState<string>(() =>
    resolveNamespace(initialNamespace)
  );
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recentsState, setRecentsState] = useState(() =>
    loadRecents(resolveNamespace(initialNamespace))
  );
  const previouslyFocusedElementRef = useRef<HTMLElement | null>(null);
  const execution = useRef(0);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(false);
  const authority = JSON.stringify([initialNamespace, namespace]);
  const currentAuthority = useRef(authority);
  currentAuthority.current = authority;
  const dynamic = useAsyncCommands(isOpen, query, authority, loadCommands);

  const captureFocusedElement = useCallback(() => {
    if (typeof document === "undefined") {
      return;
    }

    const activeElement = document.activeElement;
    previouslyFocusedElementRef.current =
      activeElement instanceof HTMLElement ? activeElement : null;
  }, []);

  const open = useCallback(() => {
    captureFocusedElement();
    setIsOpen(true);
  }, [captureFocusedElement]);

  useEffect(
    () => () => {
      execution.current++;
      running.current = false;
    },
    []
  );
  const close = useCallback(() => {
    dynamic.reset();
    execution.current++;
    running.current = false;
    setBusy(false);
    setIsOpen(false);
  }, [dynamic.reset]);

  const toggle = useCallback(() => {
    if (isOpen) {
      close();
      return;
    }
    captureFocusedElement();
    setIsOpen(true);
  }, [isOpen, close, captureFocusedElement]);

  const setCommands = useCallback((nextCommands: Command[]) => {
    registryRef.current.setCommands(nextCommands);
    setInternalCommands(registryRef.current.getCommands());
  }, []);

  const setNamespace = useCallback((nextNamespace: string) => {
    setInternalNamespace(resolveNamespace(nextNamespace));
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      if (!(event.metaKey || event.ctrlKey) || event.altKey) {
        return;
      }

      if (event.key.toLowerCase() !== "k") {
        return;
      }

      event.preventDefault();
      toggle();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [toggle]);

  useEffect(() => {
    if (isOpen) {
      return;
    }

    setQuery("");

    const previouslyFocusedElement = previouslyFocusedElementRef.current;
    if (!previouslyFocusedElement) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      if (document.contains(previouslyFocusedElement)) {
        previouslyFocusedElement.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [isOpen]);

  const resolvedCommandContext = useMemo<CommandContext>(
    () => ({
      ...commandContext,
      closePalette: close,
    }),
    [close, commandContext]
  );

  const availableCommands = useMemo(
    () => commands.filter((command) => command.isAvailable?.(resolvedCommandContext) ?? true),
    [commands, resolvedCommandContext]
  );

  useEffect(() => {
    setRecentsState(loadRecents(namespace));
  }, [namespace]);

  const rankedCommands = useMemo(
    () =>
      rankCommands({
        commands: availableCommands,
        query,
        recentsState,
      }),
    [availableCommands, query, recentsState]
  );

  const recentCommandIds = useMemo(
    () =>
      getRecentCommandIds({
        commands: availableCommands,
        recentsState,
      }),
    [availableCommands, recentsState]
  );

  const commandSections = useMemo(
    () =>
      buildCommandSections({
        rankedCommands,
        query,
        recentCommandIds,
      }),
    [rankedCommands, query, recentCommandIds]
  );

  const dialogSections = useMemo(() => {
    const sections = commandSections.map((section) => ({
      group: section.group,
      commands: section.commands.map((entry) => entry.command),
    }));
    if (dynamic.commands.length) {
      sections.push({ group: "CrmRecords", commands: dynamic.commands });
    }
    return sections;
  }, [commandSections, dynamic.commands]);
  useEffect(() => {
    setActionError(false);
    execution.current++;
    running.current = false;
    setBusy(false);
  }, [authority, query]);

  const onCommandSelect = useCallback(
    async (command: Command) => {
      if (running.current) {
        return;
      }
      const token = ++execution.current;
      const scope = currentAuthority.current;
      const active = () => execution.current === token && currentAuthority.current === scope;
      running.current = true;
      setBusy(true);
      setActionError(false);
      try {
        await command.run({
          ...resolvedCommandContext,
          navigate: (to) => {
            if (active()) {
              resolvedCommandContext.navigate(to);
            }
          },
          openExternal: (url) => {
            if (active()) {
              resolvedCommandContext.openExternal(url);
            }
          },
          closePalette: () => {
            if (active()) {
              setIsOpen(false);
            }
          },
        });
        if (!active()) {
          return;
        }
        if (command.persistRecent !== false) {
          recordUse(namespace, command.id);
          setRecentsState(loadRecents(namespace));
        }
        close();
      } catch {
        if (active()) {
          setActionError(true);
          dynamic.fail();
        }
      } finally {
        if (active()) {
          running.current = false;
          setBusy(false);
        }
      }
    },
    [namespace, close, resolvedCommandContext, dynamic]
  );

  const contextValue = useMemo<CommandPaletteContextValue>(
    () => ({
      isOpen,
      open,
      close,
      toggle,
      setCommands,
      setNamespace,
    }),
    [isOpen, open, close, toggle, setCommands, setNamespace]
  );

  return (
    <CommandPaletteContext.Provider value={contextValue}>
      {children}
      <CommandPaletteDialog
        {...(labels ? { labels } : {})}
        isOpen={isOpen}
        loading={dynamic.loading}
        failed={dynamic.error || actionError}
        busy={busy}
        onRetry={() => {
          setActionError(false);
          dynamic.refresh();
        }}
        query={query}
        sections={dialogSections}
        onOpenChange={(openState) => {
          if (openState) {
            open();
            return;
          }

          close();
        }}
        onQueryChange={setQuery}
        onCommandSelect={(command) => {
          void onCommandSelect(command);
        }}
      />
    </CommandPaletteContext.Provider>
  );
};

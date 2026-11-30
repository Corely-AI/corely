import {
  type FinanceMcpToolDiscovery,
  FinanceMcpToolNames,
  resolveCorelyLocale,
} from "@corely/contracts";
import { Button } from "@corely/ui";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { subscribeWorkspace } from "@corely/web-shared/shared/workspaces/workspace-store";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ZodType } from "zod";
import {
  getBrowserModelContext,
  type BrowserModelContext,
} from "../mcp-browser/browser-model-context";
import { createFinanceMcpClient, isFinanceMcpScopeError } from "./finance-mcp-client";
import { financeMcpCopy } from "./finance-mcp-copy";

const ACCESS_RECHECK_MS = 30_000;
type Domain = "invoices" | "expenses";

type FinanceTool = { input: ZodType<unknown>; output: ZodType<unknown> };
type FinanceToolOptions = Record<string, FinanceTool>;

type Props = { domain: Domain; tools: FinanceToolOptions };

export function FinanceBrowserToolOptIn({ domain, tools }: Props) {
  const { user, isLoading } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const surface = useSurfaceId();
  if (
    import.meta.env.VITE_BACKOFFICE_WEBMCP_ENABLED !== "true" ||
    surface !== "platform" ||
    window.top !== window ||
    isLoading ||
    !user?.activeTenantId ||
    !activeWorkspace
  ) {
    return null;
  }
  const context = getBrowserModelContext();
  if (!context) {
    return null;
  }
  return (
    <ScopedFinanceBrowserToolOptIn
      key={JSON.stringify([user.userId, user.activeTenantId, activeWorkspace.id, domain])}
      domain={domain}
      tools={tools}
      workspaceId={activeWorkspace.id}
      context={context}
    />
  );
}

function ScopedFinanceBrowserToolOptIn({
  domain,
  tools,
  workspaceId,
  context,
}: Props & { workspaceId: string; context: BrowserModelContext }) {
  const descriptionId = useId();
  const { i18n } = useTranslation();
  const copy = financeMcpCopy[resolveCorelyLocale(i18n.language)];
  const label = copy.browserLabel[domain];
  const client = useMemo(() => createFinanceMcpClient(workspaceId), [workspaceId]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [consent, setConsent] = useState<string[] | null>(null);
  const [status, setStatus] = useState<"off" | "starting" | "on" | "error">("off");
  const running = useRef<AbortController>();
  const lookup = FinanceMcpToolNames[domain].lookup;

  useEffect(() => {
    if (consent) {
      return;
    }
    const controller = new AbortController();
    void client.discover(domain, controller.signal).then(
      (discovery) => {
        if (!controller.signal.aborted) {
          setAllowed([...allowedDescriptors(discovery, tools, lookup).keys()]);
        }
      },
      () => {
        // The ordinary list remains available during a pilot discovery failure.
      }
    );
    return () => controller.abort();
  }, [client, consent, domain, lookup, tools]);

  useLayoutEffect(() => {
    if (!consent) {
      return;
    }

    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    running.current = lifecycle;
    let registration: AbortController | undefined;
    let registeredNames: string[] = [];
    let refreshing = false;
    let refreshQueued = false;

    function stop(nextStatus: "off" | "error") {
      lifecycle.abort();
      setConsent(null);
      setStatus(nextStatus);
    }

    function clearRegistration() {
      registration?.abort();
      registration = undefined;
      registeredNames = [];
    }

    async function refresh() {
      if (signal.aborted) {
        return;
      }
      if (refreshing) {
        refreshQueued = true;
        return;
      }
      refreshing = true;
      try {
        const discovery = await client.discover(domain, signal);
        if (signal.aborted) {
          return;
        }
        const descriptors = allowedDescriptors(discovery, tools, lookup);
        setAllowed([...descriptors.keys()]);
        const names = consent.filter((name) => descriptors.has(name)).sort();
        if (names.length === 0) {
          stop("off");
          return;
        }
        if (
          names.length === registeredNames.length &&
          names.every((name, index) => name === registeredNames[index])
        ) {
          return;
        }

        clearRegistration();
        registration = new AbortController();
        const registrationSignal = AbortSignal.any([signal, registration.signal]);
        registeredNames = names;

        function accessLost() {
          clearRegistration();
          void refresh();
        }

        await Promise.all(
          names.map(async (name) => {
            const descriptor = descriptors.get(name);
            if (!descriptor) {
              return;
            }
            const tool = tools[name];
            await context.registerTool(
              {
                name: descriptor.name,
                description: descriptor.description,
                inputSchema: descriptor.inputSchema,
                title: descriptor.name.replace(/_/g, " "),
                annotations: {
                  readOnlyHint: name === lookup,
                  untrustedContentHint: true,
                  consequentialHint: name !== lookup,
                },
                async execute(input, options) {
                  const callSignal = options?.signal
                    ? AbortSignal.any([registrationSignal, options.signal])
                    : registrationSignal;
                  callSignal.throwIfAborted();
                  const parsed = tool.input.safeParse(input);
                  if (!parsed.success) {
                    throw new Error("Invalid finance tool input.");
                  }
                  try {
                    return await client.tool(name, tool.output, parsed.data, callSignal);
                  } catch (error) {
                    callSignal.throwIfAborted();
                    if (isFinanceMcpScopeError(error)) {
                      accessLost();
                    }
                    throw new Error("This finance tool is unavailable.");
                  }
                },
              },
              { signal: registrationSignal }
            );
          })
        );
        if (!registrationSignal.aborted) {
          setStatus("on");
        }
      } catch (error) {
        if (!signal.aborted) {
          const denied = isFinanceMcpScopeError(error);
          if (denied) {
            setAllowed([]);
          }
          stop(denied ? "off" : "error");
        }
      } finally {
        refreshing = false;
        if (refreshQueued) {
          refreshQueued = false;
          void refresh();
        }
      }
    }

    const pageExit = () => stop("off");
    const unsubscribe = subscribeWorkspace((next) => {
      if (next !== workspaceId) {
        pageExit();
      }
    });
    window.addEventListener("pagehide", pageExit);
    const timer = window.setInterval(() => void refresh(), ACCESS_RECHECK_MS);
    setStatus("starting");
    void refresh();

    return () => {
      lifecycle.abort();
      clearRegistration();
      running.current = undefined;
      unsubscribe();
      window.removeEventListener("pagehide", pageExit);
      window.clearInterval(timer);
    };
  }, [client, consent, context, domain, lookup, tools, workspaceId]);

  if (!allowed.length) {
    return null;
  }
  const visible = consent ? allowed.filter((name) => consent.includes(name)) : allowed;
  const statusCopy = {
    off: copy.browserOff,
    starting: copy.browserStarting,
    on: copy.browserOn,
    error: copy.browserError,
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 text-sm">
      <div className="min-w-0 space-y-1">
        <p id={descriptionId} className="text-muted-foreground">
          {visible.includes(lookup) && copy.browserRead}{" "}
          {visible.some((name) => name !== lookup) && copy.browserWrite}
        </p>
        <p role="status">{statusCopy[status]}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        aria-describedby={descriptionId}
        aria-pressed={consent !== null}
        className="h-auto min-h-10 whitespace-normal text-start"
        onClick={() => {
          if (consent) {
            running.current?.abort();
            setConsent(null);
            setStatus("off");
          } else {
            setConsent(allowed);
          }
        }}
      >
        {label}
      </Button>
    </div>
  );
}

function allowedDescriptors(
  discovery: FinanceMcpToolDiscovery,
  tools: FinanceToolOptions,
  lookup: string
) {
  return new Map(
    discovery.descriptors
      .filter(
        ({ name, readOnly }) =>
          discovery.tools.includes(name) &&
          readOnly === (name === lookup) &&
          Object.prototype.hasOwnProperty.call(tools, name)
      )
      .map((descriptor) => [descriptor.name, descriptor])
  );
}

import { resolveCorelyLocale } from "@corely/contracts";
import { Button } from "@corely/ui";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { subscribeWorkspace } from "@corely/web-shared/shared/workspaces/workspace-store";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  createDailyWorkWebMcpClient,
  getDailyWorkModelContext,
  registerDailyWorkTool,
  type BrowserModelContext,
} from "./daily-work-webmcp";
import { dailyWorkWebMcpCopy } from "./daily-work-webmcp-copy";

const ACCESS_RECHECK_MS = 30_000;

export function DailyWorkWebMcpOptIn() {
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
  const context = getDailyWorkModelContext();
  if (!context) {
    return null;
  }

  return (
    <ScopedDailyWorkWebMcpOptIn
      key={JSON.stringify([user.userId, user.activeTenantId, activeWorkspace.id])}
      context={context}
      workspaceId={activeWorkspace.id}
    />
  );
}

function ScopedDailyWorkWebMcpOptIn({
  context,
  workspaceId,
}: {
  context: BrowserModelContext;
  workspaceId: string;
}) {
  const { i18n } = useTranslation();
  const text = dailyWorkWebMcpCopy[resolveCorelyLocale(i18n.language)];
  const title = text.title;
  const descriptionId = useId();
  const client = useMemo(() => createDailyWorkWebMcpClient(workspaceId), [workspaceId]);
  const [allowed, setAllowed] = useState(false);
  const [optedIn, setOptedIn] = useState(false);
  const [state, setState] = useState<"starting" | "enabled" | "disabled" | "error">("disabled");
  const registration = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    void client
      .isAllowed(controller.signal)
      .then((allowed) => {
        if (!controller.signal.aborted) {
          setAllowed(allowed);
        }
      })
      .catch(() => {
        // An optional pilot cannot interrupt ordinary task access.
      });
    return () => controller.abort();
  }, [client]);

  useLayoutEffect(() => {
    if (!optedIn) {
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    registration.current = controller;
    let timer: number | undefined;
    function stop(state: "disabled" | "error") {
      controller.abort();
      setOptedIn(false);
      setState(state);
    }
    function revoke() {
      setAllowed(false);
      stop("disabled");
    }
    const closePage = () => stop("disabled");
    function cancelOnWorkspaceChange(nextWorkspaceId: string | null) {
      if (nextWorkspaceId !== workspaceId) {
        closePage();
      }
    }
    const unsubscribe = subscribeWorkspace(cancelOnWorkspaceChange);
    window.addEventListener("pagehide", closePage);

    async function checkAccess() {
      try {
        const allowed = await client.isAllowed(signal);
        if (!signal.aborted && !allowed) {
          revoke();
        }
        return allowed && !signal.aborted;
      } catch {
        if (!signal.aborted) {
          stop("error");
        }
        return false;
      }
    }

    setState("starting");
    void (async () => {
      if (!(await checkAccess()) || signal.aborted) {
        return;
      }
      try {
        await registerDailyWorkTool({ context, client, title, signal, onAccessLost: revoke });
        if (!signal.aborted) {
          setState("enabled");
          timer = window.setInterval(() => void checkAccess(), ACCESS_RECHECK_MS);
        }
      } catch {
        if (!signal.aborted) {
          stop("error");
        }
      }
    })();

    return () => {
      controller.abort();
      registration.current = undefined;
      unsubscribe();
      window.removeEventListener("pagehide", closePage);
      window.clearInterval(timer);
    };
  }, [client, context, optedIn, title, workspaceId]);

  if (!allowed) {
    return null;
  }

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3">
      <div className="min-w-0 text-sm">
        <p id={descriptionId} className="text-muted-foreground">
          {text.description}
        </p>
        <p role="status">{text[state]}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        aria-describedby={descriptionId}
        aria-pressed={optedIn}
        onClick={() => {
          if (optedIn) {
            registration.current?.abort();
            setState("disabled");
          }
          setOptedIn(!optedIn);
        }}
      >
        {text.toggle}
      </Button>
    </div>
  );
}

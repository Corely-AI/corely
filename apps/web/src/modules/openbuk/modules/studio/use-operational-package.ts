import { HttpError } from "@corely/api-client";
import type { OperationalPackage } from "@corely/contracts";
import { useEffect, useState } from "react";
import { api } from "../../shared/api";
import { readOperationalPackage } from "./operational-package-client";

type PackageState =
  | { status: "loading" | "denied" | "error"; workspaceId: string }
  | {
      status: "ready";
      workspaceId: string;
      configuration: OperationalPackage;
      isWorkspaceAdmin: boolean;
    };

export function useOperationalPackage(workspaceId: string | undefined) {
  const [state, setState] = useState<PackageState>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!workspaceId) {
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading", workspaceId });
    void readOperationalPackage(api, workspaceId, controller.signal)
      .then(({ configuration, isWorkspaceAdmin }) => {
        if (!controller.signal.aborted) {
          setState({
            status: "ready",
            workspaceId,
            configuration,
            isWorkspaceAdmin,
          });
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const denied = error instanceof HttpError && [403, 404].includes(error.status);
          setState({ status: denied ? "denied" : "error", workspaceId });
        }
      });
    return () => controller.abort();
  }, [workspaceId, attempt]);

  return {
    state: state?.workspaceId === workspaceId ? state : undefined,
    retry: () => setAttempt((count) => count + 1),
  };
}

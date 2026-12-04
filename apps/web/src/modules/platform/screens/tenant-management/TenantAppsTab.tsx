import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useEffect, useRef, useState } from "react";
import { AppDependencyConflictSchema, type AppCatalogItem } from "@corely/contracts";
import {
  type ResolvedAppEntitlement,
  platformEntitlementsApi,
} from "@/lib/platform-entitlements-api";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@corely/ui";
import { getAppManagementPolicy } from "../apps-management-policy";

interface TenantAppsTabProps {
  tenantId: string;
  catalog: AppCatalogItem[];
  entitlements: ResolvedAppEntitlement[];
  onRefresh: () => void | Promise<void>;
}

export function TenantAppsTab({ tenantId, catalog, entitlements, onRefresh }: TenantAppsTabProps) {
  const uiCopy = useUiCopy("ui.platform-tenant-management-tenantappstab");
  const [pending, setPending] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    app: AppCatalogItem;
    action: "Enable" | "Install";
  } | null>(null);
  const [disableConfirmation, setDisableConfirmation] = useState<{
    app: AppCatalogItem;
    dependents: string[];
  } | null>(null);
  const disableCancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (disableConfirmation) {
      // A changed dependency list can reopen the same dialog during its exit animation.
      // Move focus away from the preceding destructive action before asking again.
      disableCancelRef.current?.focus();
    }
  }, [disableConfirmation]);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const name = (id: string) => catalog.find((app) => app.appId === id)?.name ?? id;

  const toggle = async (
    app: AppCatalogItem,
    enabled: boolean,
    cascade = false,
    expectedDependents?: string[]
  ) => {
    if (pending) {
      return;
    }
    setPending(app.appId);
    setError("");
    setFeedback("");
    try {
      // The existing host API resolves dependencies, validates constraints and audits.
      // A conflict never silently becomes a cascading disable.
      if (cascade) {
        await platformEntitlementsApi.updateAppEnablement(
          tenantId,
          app.appId,
          enabled,
          true,
          expectedDependents
        );
      } else {
        await platformEntitlementsApi.updateAppEnablement(tenantId, app.appId, enabled);
      }
      const outcome = enabled ? (app.enabled ? "enabled" : "installed and enabled") : "disabled";
      setFeedback(`${app.name} ${outcome}. The change was recorded in the audit log.`);
      await onRefresh();
    } catch (cause: unknown) {
      const status =
        typeof cause === "object" && cause !== null && "status" in cause ? cause.status : undefined;
      const conflict = AppDependencyConflictSchema.safeParse(
        typeof cause === "object" && cause !== null && "body" in cause ? cause.body : undefined
      );
      if (
        !enabled &&
        app.appId !== "parties" &&
        status === 409 &&
        conflict.success &&
        conflict.data.dependents.length
      ) {
        setDisableConfirmation({ app, dependents: conflict.data.dependents });
      }
      setError(
        conflict.success && conflict.data.approvalChanged
          ? "Dependent apps changed. Review the updated list before confirming again."
          : status === 409
            ? `Cannot disable ${app.name} while dependent apps are enabled. Disable those apps first, then try again.`
            : status === 403
              ? "You no longer have permission to manage team apps. No change was applied."
              : `Could not update ${app.name}. Refresh the configuration before trying again.`
      );
      await onRefresh();
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{uiCopy("enable-the-apps-your")}</p>
      {error && (
        <p role="alert" className="rounded-md border border-destructive p-4">
          {error}
        </p>
      )}
      {feedback && (
        <p role="status" className="rounded-md border p-4">
          {feedback}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {catalog.map((app) => {
          const entitlement = entitlements.find((entry) => entry.appId === app.appId);
          const enabled = entitlement?.enabled ?? false;
          const activeInstall = app.enabled === true;
          const configured = enabled && activeInstall;
          const action = configured ? "Disable" : enabled ? "Install" : "Enable";
          const policy = getAppManagementPolicy(app.appId);
          return (
            <Card key={app.appId}>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <CardTitle className="min-w-0 break-words text-lg">{app.name}</CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">
                      {activeInstall
                        ? uiCopy("active-installation")
                        : uiCopy("no-active-installation")}
                    </Badge>
                    <Badge variant={enabled ? "default" : "outline"}>
                      {enabled ? uiCopy("team-enabled") : uiCopy("team-disabled")}
                    </Badge>
                  </div>
                </div>
                <CardDescription>
                  {uiCopy("v")}
                  {app.version}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {app.description && (
                  <p className="text-sm text-muted-foreground">{app.description}</p>
                )}
                {app.dependencies.length > 0 && (
                  <p className="text-sm">
                    {uiCopy("requires") + " "}
                    {app.dependencies.map(name).join(", ")}
                  </p>
                )}
                {configured && policy.hideDisableAction ? (
                  <p className="text-sm text-muted-foreground">{policy.reason}</p>
                ) : (
                  <Button
                    className="min-h-11 w-full"
                    variant={configured ? "outline" : "default"}
                    disabled={pending !== null}
                    aria-label={`${action}: ${app.name}`}
                    onClick={() => {
                      if (!configured && app.dependencies.length) {
                        setConfirmation({
                          app,
                          action: action === "Install" ? "Install" : "Enable",
                        });
                      } else {
                        void toggle(app, !configured);
                      }
                    }}
                  >
                    {pending === app.appId ? uiCopy("saving") : `${action} app`}
                  </Button>
                )}
                {enabled && !activeInstall && !policy.hideDisableAction && (
                  <Button
                    className="min-h-11 w-full"
                    variant="outline"
                    disabled={pending !== null}
                    aria-label={`Disable for team: ${app.name}`}
                    onClick={() => {
                      void toggle(app, false);
                    }}
                  >
                    {uiCopy("disable-for-team")}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmation(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation?.action} {confirmation?.app.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {uiCopy("this-also-enables-required") + " "}
              {confirmation?.app.dependencies.map(name).join(", ")}
              {uiCopy("required-apps-and-their")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{uiCopy("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const app = confirmation?.app;
                setConfirmation(null);
                if (app) {
                  void toggle(app, true);
                }
              }}
            >
              {confirmation?.action}
              {" " + uiCopy("with-dependencies")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={disableConfirmation !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDisableConfirmation(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {uiCopy("disable") + " "}
              {disableConfirmation?.app.name}
              {" " + uiCopy("and-dependent-apps")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {uiCopy("also-disables") + " "}
              {disableConfirmation?.dependents.map(name).join(", ")}
              {uiCopy("additional-dependent-apps-require")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={disableCancelRef}>{uiCopy("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending !== null}
              onClick={() => {
                const change = disableConfirmation;
                setDisableConfirmation(null);
                if (change) {
                  void toggle(change.app, false, true, change.dependents);
                }
              }}
            >
              {uiCopy("disable-app-and-dependents")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

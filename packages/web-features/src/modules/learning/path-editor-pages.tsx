import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { TrainingPathView } from "@corely/contracts";
import type { LearningClient } from "./learning-client";
import { commandErrorKind, learningCopy, statusOf, type LearningErrorKind } from "./learning-copy";
import {
  PathForm,
  afterPathFieldEdit,
  pathFormValues,
  type PathFormFields,
  type PathFormValues,
} from "./path-form";

interface PageProps {
  client: LearningClient;
  locale?: string;
  basePath?: string;
}

function useAlive() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return alive;
}

/** Routed create page. A retry of the same input reuses its idempotency key. */
export function PathCreate({ client, locale = "en", basePath = "/learning/paths" }: PageProps) {
  const t = learningCopy(locale);
  const navigate = useNavigate();
  const [values, setValues] = useState(pathFormValues());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LearningErrorKind | "">("");
  const keys = useRef(new Map<string, string>());
  const alive = useAlive();

  async function create(fields: PathFormFields) {
    const signature = JSON.stringify(fields);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      const created = await client.pathCommand("POST", "", fields, key);
      if (alive.current) {
        navigate(`${basePath}/${created.id}`);
      }
    } catch (failure: unknown) {
      if (alive.current) {
        const kind = commandErrorKind(failure);
        setError(kind);
        toast.error(t[kind]);
      }
    } finally {
      if (alive.current) {
        setBusy(false);
      }
    }
  }

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={t.newPath}
        subtitle={t.contentNote}
        back={{ to: basePath, label: t.back }}
      />
      {error === "denied" ? (
        <p role="alert">{t.denied}</p>
      ) : (
        <PathForm
          t={t}
          client={client}
          values={values}
          onChange={(next) => {
            setError(afterPathFieldEdit);
            setValues(next);
          }}
          busy={busy}
          error={error}
          submitLabel={t.create}
          onSubmit={(fields) => void create(fields)}
          onCancel={() => navigate(basePath)}
        />
      )}
    </PageLayout>
  );
}

/** Routed edit page: full replacement of the editable fields at the loaded version. */
export function PathEdit({
  client,
  pathId,
  currentUserId,
  locale = "en",
  basePath = "/learning/paths",
}: PageProps & { pathId: string; currentUserId?: string }) {
  const t = learningCopy(locale);
  const navigate = useNavigate();
  const [path, setPath] = useState<TrainingPathView>();
  const [values, setValues] = useState<PathFormValues>(pathFormValues());
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LearningErrorKind | "">("");
  const keys = useRef(new Map<string, string>());
  const alive = useAlive();
  const detailHref = `${basePath}/${pathId}`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setPath(undefined);
    setError("");
    setLoadError("");
    void client
      .path(pathId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) {
          return;
        }
        if (!result.access.canManage) {
          setLoadError("denied");
          return;
        }
        setPath(result);
        setValues(pathFormValues(result));
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          const status = statusOf(failure);
          setLoadError(
            status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error"
          );
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, pathId, revision]);

  async function save(fields: PathFormFields) {
    if (!path) {
      return;
    }
    const body = {
      version: path.version,
      ...fields,
      ownerUserId: values.takeOwnership && currentUserId ? currentUserId : path.ownerUserId,
    };
    const signature = JSON.stringify(body);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      await client.pathCommand("PATCH", `/${encodeURIComponent(path.id)}`, body, key);
      if (alive.current) {
        navigate(detailHref);
      }
    } catch (failure: unknown) {
      if (alive.current) {
        const kind = commandErrorKind(failure);
        if (kind === "denied" || kind === "notFound") {
          setPath(undefined);
          setLoadError(kind);
        }
        setError(kind);
        toast.error(t[kind]);
      }
    } finally {
      if (alive.current) {
        setBusy(false);
      }
    }
  }

  if (loading) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.loading} />
      </PageLayout>
    );
  }
  if (!path) {
    return (
      <PageLayout>
        <PageHeader title={t.editPath} back={{ to: basePath, label: t.back }} />
        <div role="alert" className="space-y-3">
          <p>{t[loadError || "error"]}</p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }
  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={t.editPath}
        subtitle={`${path.name} · ${t.version} ${path.version}`}
        back={{ to: detailHref, label: t.backToPath }}
      />
      {path.status === "archived" ? (
        <p role="alert">{t.archivedConflict}</p>
      ) : (
        <PathForm
          t={t}
          client={client}
          values={values}
          onChange={(next) => {
            setError(afterPathFieldEdit);
            setValues(next);
          }}
          busy={busy}
          error={error}
          submitLabel={t.save}
          onSubmit={(fields) => void save(fields)}
          onCancel={() => navigate(detailHref)}
          onReload={() => setRevision((value) => value + 1)}
          offerOwnership={Boolean(currentUserId) && path.ownerUserId !== currentUserId}
        />
      )}
    </PageLayout>
  );
}

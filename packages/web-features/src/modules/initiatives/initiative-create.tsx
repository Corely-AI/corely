import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CreateInitiative } from "@corely/contracts";
import { InitiativeForm, initiativeFormValues } from "./initiative-form";
import type { InitiativesClient } from "./initiatives-client";
import { errorKind, initiativesCopy, type InitiativesErrorKind } from "./initiatives-copy";

/** Routed create page. A retry of the same input reuses its idempotency key. */
export function InitiativeCreate({
  client,
  locale = "en",
}: {
  client: InitiativesClient;
  locale?: string;
}) {
  const t = initiativesCopy(locale);
  const navigate = useNavigate();
  const [values, setValues] = useState(initiativeFormValues());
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

  async function create(fields: Required<CreateInitiative>) {
    const signature = JSON.stringify(fields);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      const created = await client.command("POST", "", fields, key);
      if (alive.current) {
        navigate(`/initiatives/${created.id}`);
      }
    } catch (failure: unknown) {
      if (alive.current) {
        setError(errorKind(failure));
        setBusy(false);
      }
    }
  }

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={t.newInitiative}
        subtitle={t.intro}
        back={{ to: "/initiatives", label: t.back }}
      />
      {error === "denied" ? (
        <p role="alert">{t.denied}</p>
      ) : (
        <InitiativeForm
          t={t}
          client={client}
          values={values}
          onChange={(next) => {
            setError("");
            setValues(next);
          }}
          busy={busy}
          error={error}
          submitLabel={t.create}
          onSubmit={(fields) => void create(fields)}
          onCancel={() => navigate("/initiatives")}
        />
      )}
    </PageLayout>
  );
}

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CreateEquipment } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import { assetsCopy, commandErrorKind, type AssetsErrorKind } from "./assets-copy";
import { EquipmentForm, afterEquipmentFieldEdit, equipmentFormValues } from "./equipment-form";

/** Routed create page. A retry of the same input reuses its idempotency key. */
export function EquipmentCreate({
  client,
  locale = "en",
  basePath = "/equipment",
}: {
  client: AssetsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = assetsCopy(locale);
  const navigate = useNavigate();
  const [values, setValues] = useState(equipmentFormValues());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AssetsErrorKind | "">("");
  const keys = useRef(new Map<string, string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function create(fields: Required<CreateEquipment>) {
    const signature = JSON.stringify(fields);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      const created = await client.command("POST", "", fields, key);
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
        title={t.newEquipment}
        subtitle={t.registerNote}
        back={{ to: basePath, label: t.back }}
      />
      {error === "denied" ? (
        <p role="alert">{t.denied}</p>
      ) : (
        <EquipmentForm
          t={t}
          values={values}
          onChange={(next) => {
            setError((current) => afterEquipmentFieldEdit(current, values, next));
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

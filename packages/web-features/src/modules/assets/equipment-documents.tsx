import { useRef, useState, type FormEvent } from "react";
import { Button, Input, Label } from "@corely/ui";
import { MAX_EQUIPMENT_DOCUMENT_BYTES, type EquipmentView } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import { commandErrorKind, formatInstant, type AssetsCopy } from "./assets-copy";

const mediaTypes = ["application/pdf", "image/png", "image/jpeg"];

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    // A data URL is `data:<type>;base64,<payload>`.
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Private files kept with the equipment. Commands report their outcome through `onCommand`. */
export function EquipmentDocuments({
  t,
  client,
  equipment,
  locale,
  canManage,
  busy,
  run,
}: {
  t: AssetsCopy;
  client: AssetsClient;
  equipment: EquipmentView;
  locale: string;
  canManage: boolean;
  busy: boolean;
  /** Runs an equipment command with retry-key reuse and shared error handling. */
  run: (
    name: string,
    method: "POST" | "DELETE",
    path: string,
    body: (version: number) => unknown
  ) => Promise<boolean>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [removing, setRemoving] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !mediaTypes.includes(file.type) || file.size > MAX_EQUIPMENT_DOCUMENT_BYTES) {
      setMessage(t.invalidFile);
      return;
    }
    setMessage("");
    let base64: string;
    try {
      base64 = await toBase64(file);
    } catch {
      setMessage(t.invalidFile);
      return;
    }
    const done = await run(
      `upload:${file.name}:${file.size}:${file.lastModified}`,
      "POST",
      "/documents",
      (version) => ({ version, filename: file.name, contentType: file.type, base64 })
    );
    if (done) {
      setFile(null);
      if (input.current) {
        input.current.value = "";
      }
    }
  }

  async function download(documentId: string, filename: string) {
    setMessage("");
    try {
      saveBlob(await client.downloadDocument(equipment.id, documentId), filename);
    } catch (error: unknown) {
      setMessage(commandErrorKind(error) === "denied" ? t.denied : t.documentUnavailable);
    }
  }

  return (
    <section aria-labelledby="equipment-documents" className="space-y-3">
      <h2 id="equipment-documents" className="text-lg font-semibold">
        {t.documents}
      </h2>
      <p className="text-sm text-muted-foreground">{t.documentsHint}</p>
      {equipment.documents.length === 0 ? (
        <p className="text-sm">{t.noDocuments}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {equipment.documents.map((document) => (
            <li
              key={document.documentId}
              className="flex flex-wrap items-center justify-between gap-2 p-3"
            >
              <span className="min-w-0 break-words">
                {document.filename}
                <span className="block text-xs text-muted-foreground">
                  {formatInstant(document.createdAt, locale)}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`${t.download}: ${document.filename}`}
                  onClick={() => void download(document.documentId, document.filename)}
                >
                  {t.download}
                </Button>
                {canManage &&
                  (removing === document.documentId ? (
                    <>
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            `remove:${document.documentId}`,
                            "DELETE",
                            `/documents/${encodeURIComponent(document.documentId)}`,
                            (version) => ({ version })
                          ).then(() => setRemoving(""))
                        }
                      >
                        {t.confirm}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setRemoving("")}>
                        {t.cancel}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      aria-label={`${t.remove}: ${document.filename}`}
                      onClick={() => setRemoving(document.documentId)}
                    >
                      {t.remove}
                    </Button>
                  ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {removing && <p className="text-sm">{t.confirmRemove}</p>}
      {canManage && (
        <form
          className="flex flex-wrap items-end gap-2"
          aria-label={t.addDocument}
          onSubmit={(event) => void upload(event)}
        >
          <div className="grid gap-1">
            <Label htmlFor="equipment-file">{t.chooseFile}</Label>
            <Input
              id="equipment-file"
              ref={input}
              type="file"
              accept={mediaTypes.join(",")}
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setMessage("");
              }}
            />
          </div>
          <Button type="submit" variant="outline" disabled={busy || !file}>
            {t.upload}
          </Button>
        </form>
      )}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </section>
  );
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { Button, Input, Label } from "@corely/ui";
import type { HiringCandidate } from "@corely/contracts";
import { denied } from "./hiring-client";
import { useHiring, useHiringCommand } from "./hiring-context";

export function CandidateFiles({
  candidate,
  canUpload,
}: {
  candidate: HiringCandidate;
  canUpload: boolean;
}) {
  const { client, t, revoke } = useHiring();
  const { submit, busy, feedback, reset, discard } = useHiringCommand();
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const download = useRef<AbortController>();
  const reader = useRef<FileReader>();
  useEffect(
    () => () => {
      download.current?.abort();
      reader.current?.abort();
    },
    []
  );
  async function save(id: string, filename: string) {
    download.current?.abort();
    const controller = new AbortController();
    download.current = controller;
    setError("");
    try {
      const blob = await client.download(candidate.id, id, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      if (controller.signal.aborted) {
        return;
      }
      if (denied(reason)) {
        revoke();
      } else {
        setError(t.error);
      }
    }
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = input.current?.files?.[0];
    reset();
    setError("");
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 2 * 1024 * 1024 ||
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setError(t.invalidFile);
      return;
    }
    setReading(true);
    reader.current = new FileReader();
    reader.current.onerror = () => {
      setReading(false);
      setError(t.invalidFile);
    };
    reader.current.onload = async () => {
      setReading(false);
      const base64 = String(reader.current?.result).split(",")[1] ?? "";
      const result = await submit({
        type: "uploadDocument",
        id: candidate.id,
        version: candidate.version,
        filename: file.name,
        base64,
      });
      if (result) {
        form.reset();
      }
    };
    reader.current.readAsDataURL(file);
  }
  if (!canUpload && !candidate.documents.length) {
    return null;
  }
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="font-medium">{t.privateFiles}</h3>
      {candidate.documents.map((doc) => (
        <Button
          key={doc.id}
          variant="link"
          className="flex h-auto max-w-full whitespace-normal px-0 text-left"
          aria-label={t.download + " " + doc.filename}
          onClick={() => void save(doc.id, doc.filename)}
        >
          <Download className="mr-2 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{doc.filename}</span>
        </Button>
      ))}
      {canUpload && (
        <form onSubmit={upload} className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={"pdf-" + candidate.id}>{t.upload} · 2 MB</Label>
            <Input
              ref={input}
              onChange={() => {
                discard();
                setError("");
              }}
              name="pdf"
              type="file"
              id={"pdf-" + candidate.id}
              accept=".pdf,application/pdf"
              required
              disabled={reading || busy}
            />
          </div>
          <Button variant="outline" disabled={reading || busy} type="submit">
            {reading || busy ? t.saving : t.upload}
          </Button>
        </form>
      )}
      {feedback}
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

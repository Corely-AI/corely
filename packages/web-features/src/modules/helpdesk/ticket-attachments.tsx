import { useEffect, useState, type ChangeEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button, Label } from "@corely/ui";
import { SUPPORT_TICKET_MAX_ATTACHMENTS, type SupportTicketDetail } from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import { fill, type HelpdeskCopy } from "./helpdesk-copy";
import {
  selectImages,
  SUPPORT_IMAGE_ACCEPT,
  SUPPORT_IMAGE_MAX_MB,
  toAttachment,
} from "./support-images";

/** Images of a ticket. Each one opens through a short-lived link the API issues on request. */
export function TicketAttachments({
  t,
  client,
  detail,
  onChanged,
}: {
  t: HelpdeskCopy;
  client: HelpdeskClient;
  detail: SupportTicketDetail;
  onChanged: () => Promise<unknown>;
}) {
  const location = useLocation();
  const state = location.state as { failedImages?: number } | null;
  const [failed, setFailed] = useState(state?.failedImages ?? 0);
  const [notice, setNotice] = useState("");
  const [openError, setOpenError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const ticketId = detail.ticket.id;
  const navigate = useNavigate();
  const { pathname } = location;
  const arrivedWithFailures = Boolean(state?.failedImages);
  useEffect(() => {
    // Shown once: the history entry would otherwise repeat the notice after a reload.
    if (arrivedWithFailures) {
      navigate(pathname, { replace: true, state: null });
    }
  }, [arrivedWithFailures, navigate, pathname]);

  async function open(attachmentId: string) {
    setOpenError(false);
    // Opened synchronously so the browser treats it as part of the click.
    const tab = window.open("", "_blank");
    try {
      const url = await client.attachmentUrl(ticketId, attachmentId);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.assign(url);
      }
    } catch {
      tab?.close();
      setOpenError(true);
    }
  }

  async function add(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    const images = selectImages(files, SUPPORT_TICKET_MAX_ATTACHMENTS - detail.attachments.length);
    setNotice(images.length < files.length ? t.attachmentsRejected : "");
    setUploading(true);
    let failures = 0;
    for (const image of images) {
      await toAttachment(image)
        .then((body) => client.attach(ticketId, body))
        .catch(() => {
          failures += 1;
        });
    }
    setFailed(failures);
    await onChanged();
    setUploading(false);
  }

  if (!detail.attachments.length && !detail.canAttach) {
    return null;
  }
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">{t.attachments}</h3>
      {detail.attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-sm">
          {detail.attachments.map((attachment, index) => (
            <li key={attachment.id}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void open(attachment.id)}
              >
                {fill(t.attachmentLabel, { number: index + 1 })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failed > 0 && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t.imagesNotUploaded}
        </p>
      )}
      {openError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t.imageOpenFailed}
        </p>
      )}
      {detail.canAttach && (
        <div className="grid gap-1">
          <Label htmlFor="support-add-images">{t.addImages}</Label>
          <input
            id="support-add-images"
            type="file"
            accept={SUPPORT_IMAGE_ACCEPT}
            multiple
            className="max-w-full text-sm"
            disabled={uploading}
            aria-describedby="support-add-images-hint"
            onChange={(event) => void add(event)}
          />
          <p id="support-add-images-hint" className="text-sm text-muted-foreground">
            {fill(t.attachmentsHint, {
              max: SUPPORT_TICKET_MAX_ATTACHMENTS,
              size: SUPPORT_IMAGE_MAX_MB,
            })}
          </p>
          <p role="status" className="text-sm">
            {uploading ? t.uploading : notice}
          </p>
        </div>
      )}
    </div>
  );
}

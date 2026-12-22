import { Buffer } from "node:buffer";

const deliveryStatusType = /^message\/(?:global-)?delivery-status(?:\s*;|$)/i;
const returnedMessageType =
  /^(?:message\/(?:rfc822|global|global-headers)|text\/rfc822-headers)(?:\s*;|$)/i;

export function isDeliveryReport(contentType?: string): boolean {
  return (
    /^multipart\/report\s*;/i.test(contentType ?? "") &&
    /;\s*report-type\s*=\s*(?:"(?:global-)?delivery-status"|(?:global-)?delivery-status)\s*(?:;|$)/i.test(
      contentType ?? ""
    )
  );
}

function headers(source: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const line of source.replace(/\n[ \t]+/g, " ").split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0) {
      result.set(line.slice(0, separator).toLowerCase(), line.slice(separator + 1).trim());
    }
  }
  return result;
}

function entity(source: string) {
  const separator = source.indexOf("\n\n");
  return {
    headers: headers(separator < 0 ? source : source.slice(0, separator)),
    body: separator < 0 ? "" : source.slice(separator + 2),
  };
}

function decodedBody(part: ReturnType<typeof entity>): string {
  const encoding = part.headers.get("content-transfer-encoding")?.toLowerCase();
  if (encoding === "base64") {
    return Buffer.from(part.body, "base64").toString("utf8").replace(/\r\n/g, "\n");
  }
  if (encoding === "quoted-printable") {
    const bytes = part.body
      .replace(/=\n/g, "")
      .replace(/=([0-9a-f]{2})/gi, (_, octet: string) => String.fromCharCode(parseInt(octet, 16)));
    return Buffer.from(bytes, "latin1").toString("utf8").replace(/\r\n/g, "\n");
  }
  return part.body;
}

/** Read machine-readable failure fields only. Subjects and diagnostic prose do not identify sends. */
export function readDeliveryFailure(raw: string) {
  const report = entity(raw.replace(/\r\n/g, "\n"));
  const type = report.headers.get("content-type");
  if (!isDeliveryReport(type)) {
    return undefined;
  }
  const match = /;\s*boundary\s*=\s*(?:"([^"\n]+)"|([^;\s]+))/i.exec(type ?? "");
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary || boundary.length > 70) {
    return undefined;
  }
  const delimiter = "--" + boundary;
  const parts: string[][] = [];
  let part: string[] | undefined;
  for (const line of report.body.split("\n")) {
    const trimmed = line.trimEnd();
    if (trimmed === delimiter + "--") {
      break;
    }
    if (trimmed === delimiter) {
      part = [];
      parts.push(part);
    } else {
      part?.push(line);
    }
  }
  // RFC 3464 puts the machine-readable status second and optionally returns headers third.
  const status = entity(parts[1]?.join("\n") ?? "");
  if (!deliveryStatusType.test(status.headers.get("content-type") ?? "")) {
    return undefined;
  }
  const returned = entity(parts[2]?.join("\n") ?? "");
  const blocks = decodedBody(status)
    .trim()
    .split(/\n[ \t]*\n/);
  const reportHeaders = headers(blocks[0]);
  const returnedId = returnedMessageType.test(returned.headers.get("content-type") ?? "")
    ? entity(decodedBody(returned)).headers.get("message-id")
    : undefined;
  const ids = new Set(
    [
      returnedId,
      reportHeaders.get("original-message-id"),
      reportHeaders.get("x-original-message-id"),
    ].filter((id): id is string => !!id)
  );
  const [messageId] = ids;
  if (ids.size !== 1 || messageId.length > 998 || !/^<[^<>\s"@]+@[^<>\s"@]+>$/.test(messageId)) {
    return undefined;
  }

  const recipients = blocks.slice(1).flatMap((block) => {
    const fields = headers(block);
    if (
      fields.get("action")?.toLowerCase() !== "failed" ||
      !/^[45]\.\d{1,3}\.\d{1,3}$/.test(fields.get("status") ?? "")
    ) {
      return [];
    }
    const recipient = fields.get("original-recipient") ?? fields.get("final-recipient");
    const address = /^(?:rfc822|utf-8)\s*;\s*([^<>\s@]+@[^<>\s@]+)$/i.exec(recipient ?? "")?.[1];
    return address ? [address.toLowerCase()] : [];
  });
  return recipients.length ? { messageId, recipients: [...new Set(recipients)] } : undefined;
}

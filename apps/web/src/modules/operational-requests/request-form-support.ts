import {
  LinkOperationalRequestProcedureSchema,
  OperationalRequestRoutingMissingCode,
} from "@corely/contracts";

/** Procedure id from a same-origin published Knowledge link, or null. */
export function publishedProcedureId(raw: string) {
  try {
    const url = new URL(raw.trim(), window.location.origin);
    const prefix = "/knowledge/published/";
    if (url.origin !== window.location.origin || !url.pathname.startsWith(prefix)) {
      return null;
    }
    const parsed = LinkOperationalRequestProcedureSchema.shape.procedureId.safeParse(
      url.pathname.slice(prefix.length).replace(/\/$/, "")
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function isRoutingError(error: unknown) {
  if (typeof error !== "object" || error === null || !("body" in error)) {
    return false;
  }
  const { body } = error;
  return (
    typeof body === "object" &&
    body !== null &&
    "code" in body &&
    body.code === OperationalRequestRoutingMissingCode
  );
}

/** PDF, PNG or JPEG up to 2 MB. */
export function isAcceptedAttachment(file: File) {
  return (
    ["application/pdf", "image/png", "image/jpeg"].includes(file.type) &&
    file.size <= 2 * 1024 * 1024
  );
}

/** Base64 of the file bytes, encoded in chunks to stay within argument limits. */
export async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  }
  return btoa(binary);
}

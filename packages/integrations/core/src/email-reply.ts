export function humanReplyReference(headers: ReadonlyMap<string, string>): string | undefined {
  const reference = headers.get("in-reply-to")?.trim();
  if (
    !reference ||
    (headers.has("auto-submitted") &&
      headers.get("auto-submitted")?.toLowerCase().trim() !== "no") ||
    /^(bulk|list|junk|auto_reply)$/i.test(headers.get("precedence")?.trim() ?? "") ||
    headers.has("list-id") ||
    headers.get("return-path")?.trim() === "<>" ||
    /multipart\/report/i.test(headers.get("content-type") ?? "")
  ) {
    return undefined;
  }
  return reference;
}

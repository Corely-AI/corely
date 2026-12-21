// The wire schema counts UTF-16 units. Avoid cutting a surrogate pair at either edge.
export function bulkLeadTitle(prefix: string, displayName: string) {
  const limit = 200;
  const separator = " – ";
  const name = displayName.trim();
  if (name.length > limit) {
    return "…" + name.slice(1 - limit).replace(/^[\uDC00-\uDFFF]/, "");
  }
  const room = limit - name.length - separator.length;
  const start = prefix
    .slice(0, Math.max(0, room))
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  return start ? start + separator + name : name;
}

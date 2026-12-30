/** Bound text by UTF-16 length without ending in half of a supplementary character. */
export function clipSupportEmailText(text: string, limit: number) {
  const clipped = text.slice(0, limit);
  const last = clipped.charCodeAt(clipped.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? clipped.slice(0, -1) : clipped;
}

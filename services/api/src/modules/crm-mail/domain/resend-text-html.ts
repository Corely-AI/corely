import LinkifyIt from "linkify-it";
import { escapeHtml } from "./email-html";

const links = new LinkifyIt().set({ fuzzyLink: false, fuzzyEmail: false });
const renderText = (text: string) => escapeHtml(text).replace(/\r\n|\r|\n/g, "<br>");

export const renderResendTextHtml = (text: string) => {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of links.match(text) ?? []) {
    if (match.schema !== "http:" && match.schema !== "https:") {
      continue;
    }
    parts.push(renderText(text.slice(cursor, match.index)));
    const url = escapeHtml(match.raw);
    parts.push(`<a href="${url}">${url}</a>`);
    cursor = match.lastIndex;
  }
  parts.push(renderText(text.slice(cursor)));
  return `<div style="white-space:pre-wrap">${parts.join("")}</div>`;
};

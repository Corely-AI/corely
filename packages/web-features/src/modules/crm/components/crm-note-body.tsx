import { createElement, useMemo, type ReactNode } from "react";
import { Markdown } from "@corely/web-shared/shared/components/Markdown";

const tags = new Set([
  "p",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "blockquote",
  "ul",
  "ol",
  "li",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "pre",
  "code",
  "a",
  "hr",
  "span",
]);
const blocked = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "img",
  "svg",
  "math",
  "link",
  "meta",
]);

/** Preserve existing editor formatting while rendering only known elements and attributes. */
export function CrmNoteBody({ body }: { body: string }) {
  const html = /<[a-z][\s\S]*>/i.test(body);
  const content = useMemo(() => {
    if (!html || typeof DOMParser === "undefined") {
      return null;
    }
    const parsed = new DOMParser().parseFromString(body, "text/html");
    function render(node: Node, key: string): ReactNode {
      if (node.nodeType === 3) {
        return node.textContent;
      }
      if (node.nodeType !== 1) {
        return null;
      }
      const element = node as Element;
      const tag = element.tagName.toLowerCase();
      if (blocked.has(tag)) {
        return null;
      }
      const children = Array.from(node.childNodes).map((child, index) =>
        render(child, key + "." + index)
      );
      if (!tags.has(tag)) {
        return createElement("span", { key }, children);
      }
      if (tag === "a") {
        const href = element.getAttribute("href")?.trim() ?? "";
        const safe =
          /^(https?:|mailto:|tel:)/i.test(href) ||
          (href.startsWith("/") && !href.startsWith("//")) ||
          href.startsWith("#");
        return createElement(
          "a",
          {
            key,
            ...(safe ? { href, target: "_blank", rel: "noopener noreferrer" } : {}),
          },
          children
        );
      }
      return tag === "br" || tag === "hr"
        ? createElement(tag, { key })
        : createElement(tag, { key }, children);
    }
    return Array.from(parsed.body.childNodes).map((node, index) => render(node, String(index)));
  }, [body, html]);
  return content ? (
    <div className="prose prose-sm max-w-none text-muted-foreground dark:prose-invert">
      {content}
    </div>
  ) : (
    <Markdown content={body} className="text-sm text-muted-foreground" />
  );
}

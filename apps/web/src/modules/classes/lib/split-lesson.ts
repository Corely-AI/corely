export type LessonSection = { title: string; content: string };
export type Lesson = { intro: string; sections: LessonSection[] };

const LINK_DEFINITION =
  /^ {0,3}\[(?!\^)[^\]]+\]:[ \t]*\S+(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/;
const FOOTNOTE_DEFINITION = /^ {0,3}\[\^[^\]\s]+\]:/;
const INDENTED = /^(?: {4}|\t)/;
const PARAGRAPH = /^ {0,3}(?![-*+]\s|\d+[.)]\s|[>#|]|[-*_`~]{3})\S/;

// Markers next to a digit are multiplication signs, as in "2*3".
const plainTitle = (heading: string) =>
  heading
    .replace(/\s+#+\s*$/, "")
    .replace(/(^|\D)(\*\*|\*|`)(\S(?:.*?\S)?)\2(?!\d)/g, "$1$3")
    .trim();

/** Tells for each line whether it belongs to a fenced code block. */
function findCode(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    // Backticks later in the line make it inline code.
    const marker = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line);
    if (!fence) {
      fence = marker?.[1] ?? null;
      return Boolean(fence);
    }
    if (marker?.[1].startsWith(fence) && !marker[2].trim()) {
      fence = null;
    }
    return true;
  });
}

/** Collects link and footnote definitions, which apply to the whole text wherever they stand. */
function findDefinitions(lines: string[], isCode: boolean[]): string {
  const found: string[] = [];
  let inFootnote = false;

  lines.forEach((line, index) => {
    const previous = lines[index - 1] ?? "";
    if (isCode[index]) {
      inFootnote = false;
    } else if (FOOTNOTE_DEFINITION.test(line)) {
      inFootnote = true;
      found.push("", line);
    } else if (
      inFootnote &&
      (!line.trim() || INDENTED.test(line) || (previous.trim() && PARAGRAPH.test(line)))
    ) {
      found.push(line);
    } else {
      inFootnote = false;
      // A link definition cannot interrupt a paragraph.
      const canStart = !previous.trim() || /^ {0,3}#/.test(previous);
      if (LINK_DEFINITION.test(line) && (canStart || LINK_DEFINITION.test(previous))) {
        found.push("", line);
      }
    }
  });

  return found
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Splits Markdown notes at their second-level headings. Headings inside code blocks are text. Every
 * part is rendered on its own, so each one gets the definitions of the whole text.
 */
export function splitLesson(notes: string): Lesson {
  const lines = notes.split(/\r?\n/);
  const isCode = findCode(lines);
  const intro: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];

  lines.forEach((line, index) => {
    const heading = isCode[index] ? null : /^ {0,3}##[ \t]+(.*\S)/.exec(line);
    if (heading) {
      sections.push({ title: plainTitle(heading[1]), lines: [] });
    } else {
      (sections.at(-1)?.lines ?? intro).push(line);
    }
  });

  // One heading is a short note, which reads better without a section to open.
  if (sections.length < 2) {
    return { intro: notes.trim(), sections: [] };
  }

  const definitions = findDefinitions(lines, isCode);
  const complete = (part: string[]) => {
    const content = part.join("\n").trim();
    return content && definitions ? `${content}\n\n${definitions}` : content;
  };
  return {
    intro: complete(intro),
    sections: sections.map(({ title, lines: part }) => ({ title, content: complete(part) })),
  };
}

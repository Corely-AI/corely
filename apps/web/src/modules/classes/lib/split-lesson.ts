export type LessonSection = { title: string; content: string };
export type Lesson = { intro: string; sections: LessonSection[] };

const plainTitle = (heading: string) =>
  heading
    .replace(/\s+#+\s*$/, "")
    .replace(/(\*\*|\*|`)(.+?)\1/g, "$2")
    .trim();

/** Splits Markdown notes at their second-level headings. Headings inside code blocks are text. */
export function splitLesson(notes: string): Lesson {
  const intro: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];
  let fence: string | null = null;

  for (const line of notes.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && !fence) {
      fence = marker[1];
    } else if (marker && fence && marker[1].startsWith(fence) && !marker[2].trim()) {
      fence = null;
    }

    const heading = fence ? null : /^ {0,3}##[ \t]+(.*\S)/.exec(line);
    if (heading) {
      sections.push({ title: plainTitle(heading[1]), lines: [] });
    } else {
      (sections.at(-1)?.lines ?? intro).push(line);
    }
  }

  // One heading is a short note, which reads better without a section to open.
  if (sections.length < 2) {
    return { intro: notes.trim(), sections: [] };
  }
  return {
    intro: intro.join("\n").trim(),
    sections: sections.map(({ title, lines }) => ({ title, content: lines.join("\n").trim() })),
  };
}

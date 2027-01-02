import { describe, expect, it } from "vitest";
import { splitLesson } from "./split-lesson";

describe("splitLesson", () => {
  it("splits at second-level headings and keeps the text before the first one", () => {
    expect(
      splitLesson(
        "# Lesson 2\r\n\r\nBring a pen.\r\n\r\n## 1 Goals\r\n\r\n- Read\r\n\r\n## 2 Plan\r\n"
      )
    ).toEqual({
      intro: "# Lesson 2\n\nBring a pen.",
      sections: [
        { title: "1 Goals", content: "- Read" },
        { title: "2 Plan", content: "" },
      ],
    });
  });

  it("keeps deeper headings and code blocks inside their section", () => {
    const { sections } = splitLesson(
      "## One\n### 1.1 Part\n```md\n## Not a section\n~~~\n```\n## Two\ntext"
    );
    expect(sections).toEqual([
      { title: "One", content: "### 1.1 Part\n```md\n## Not a section\n~~~\n```" },
      { title: "Two", content: "text" },
    ]);
  });

  it("shows formatted headings as plain titles", () => {
    const { sections } = splitLesson("## *haben* or **sein** ##\na\n## Use `snake_case_name`\nb");
    expect(sections.map(({ title }) => title)).toEqual(["haben or sein", "Use snake_case_name"]);
  });

  it("does not take a line of inline code for the start of a code block", () => {
    const { sections } = splitLesson("## Goals\n```ls -la``` lists files\n## Answer key\n1 b");
    expect(sections).toEqual([
      { title: "Goals", content: "```ls -la``` lists files" },
      { title: "Answer key", content: "1 b" },
    ]);
  });

  it("keeps multiplication signs in titles", () => {
    const { sections } = splitLesson("## 3 * 4 * 5\na\n## 2*3 und 4*5\nb\n## ge*mach*t\nc");
    expect(sections.map(({ title }) => title)).toEqual(["3 * 4 * 5", "2*3 und 4*5", "gemacht"]);
  });

  it("repeats only real definitions in every section", () => {
    const { intro, sections } = splitLesson(
      "Start[^a]\n## One\n[^a]: Note\n\n    More\n- A list\n[x]: /part-of-the-list\n\n[b]: https://example.test\nText\n## Two\n```\n[c]: /code\n```\n[Anna]: Wie geht es dir?"
    );
    const definitions = "[^a]: Note\n\n    More\n\n[b]: https://example.test";
    expect(intro).toBe(`Start[^a]\n\n${definitions}`);
    expect(sections[1].content).toBe(
      `\`\`\`\n[c]: /code\n\`\`\`\n[Anna]: Wie geht es dir?\n\n${definitions}`
    );
  });

  it("leaves notes with fewer than two headings whole", () => {
    expect(splitLesson("  Bring the book.\n")).toEqual({ intro: "Bring the book.", sections: [] });
    expect(splitLesson("## Reminder\nBring the book.")).toEqual({
      intro: "## Reminder\nBring the book.",
      sections: [],
    });
    expect(splitLesson(" \n ")).toEqual({ intro: "", sections: [] });
  });
});

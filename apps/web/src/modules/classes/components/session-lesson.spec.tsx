import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SessionLesson } from "./session-lesson";

afterEach(cleanup);

const section = (name: string) => screen.getByRole("button", { name });

describe("session lesson", () => {
  it("shows footnotes and reference links that are defined in another section", () => {
    render(
      <SessionLesson
        notes={`## Goals

Say *doch*[^1] and use [the map][map].

## Notes

Done.

[^1]: Only after a negative question,
    as in "Hast du kein Auto?"

[map]: https://example.test/map`}
      />
    );
    fireEvent.click(section("Goals"));

    const goals = screen.getByRole("region", { name: "Goals" });
    expect(goals).toHaveTextContent('Only after a negative question, as in "Hast du kein Auto?"');
    expect(goals).not.toHaveTextContent("[^1]");
    expect(screen.getByRole("link", { name: "the map" })).toHaveAttribute(
      "href",
      "https://example.test/map"
    );

    fireEvent.click(section("Notes"));
    expect(screen.getByRole("region", { name: "Notes" })).toHaveTextContent(/^Done\.$/);
  });

  it("keeps the same section open when the notes change", () => {
    const { rerender } = render(
      <SessionLesson notes={"## Goals\na\n## Homework\nb\n## Answer key\nc"} />
    );
    fireEvent.click(section("Homework"));

    rerender(<SessionLesson notes={"## Homework\nb\n## Answer key\nc"} />);
    expect(section("Homework")).toHaveAttribute("aria-expanded", "true");
    expect(section("Answer key")).toHaveAttribute("aria-expanded", "false");
  });

  it("opens sections with the same title separately", () => {
    render(<SessionLesson notes={"## Exercise\na\n## Exercise\nb"} />);
    const [first, second] = screen.getAllByRole("button", { name: "Exercise" });
    fireEvent.click(second);
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(second).toHaveAttribute("aria-expanded", "true");
  });
});

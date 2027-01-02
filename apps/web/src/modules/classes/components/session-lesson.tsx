import { useMemo } from "react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Card,
  CardContent,
  Markdown,
} from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { splitLesson } from "../lib/split-lesson";

const markdownClassName = "min-w-0 space-y-3 break-words text-foreground [&_table]:text-sm";

export function SessionLesson({ notes }: { notes?: string | null }) {
  const uiCopy = useUiCopy("ui.classes-sessiondetailpage");
  const lesson = useMemo(() => splitLesson(notes ?? ""), [notes]);

  if (!lesson.intro && lesson.sections.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div>
          <h2 className="text-sm font-semibold">{uiCopy("lesson")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{uiCopy("lesson-staff-only")}</p>
        </div>
        {lesson.intro ? <Markdown content={lesson.intro} className={markdownClassName} /> : null}
        {lesson.sections.length > 0 ? (
          <Accordion type="multiple" className="border-t border-border">
            {lesson.sections.map((section, index) => {
              // By title, so that new notes cannot open another section, such as the answer key.
              const repeats = lesson.sections
                .slice(0, index)
                .filter(({ title }) => title === section.title).length;
              const id = `${repeats}:${section.title}`;
              return (
                <AccordionItem key={id} value={id}>
                  <AccordionTrigger className="gap-3 py-3 text-left text-sm">
                    {section.title}
                  </AccordionTrigger>
                  <AccordionContent>
                    <Markdown content={section.content} className={markdownClassName} />
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
        ) : null}
      </CardContent>
    </Card>
  );
}

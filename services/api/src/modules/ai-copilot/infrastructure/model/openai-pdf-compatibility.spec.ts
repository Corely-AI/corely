import { Buffer } from "node:buffer";
import { createOpenAI } from "@ai-sdk/openai";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { expect, it, vi } from "vitest";

it("sends a UI PDF attachment to OpenAI as one base64 data URL", async () => {
  const pdfUrl = `data:application/pdf;base64,${Buffer.from("%PDF-1.4 synthetic fixture").toString("base64")}`;
  const messages: UIMessage[] = [
    {
      id: "fixture",
      role: "user",
      parts: [
        { type: "file", filename: "fixture.pdf", mediaType: "application/pdf", url: pdfUrl },
        { type: "text", text: "Read this fixture." },
      ],
    },
  ];
  const fetchProvider = vi.fn<typeof fetch>(async () => new Response(null, { status: 400 }));
  const provider = createOpenAI({ apiKey: "fixture", fetch: fetchProvider });
  const stream = streamText({
    model: provider.responses("gpt-5.6"),
    messages: await convertToModelMessages(messages),
    maxRetries: 0,
    onError: () => undefined,
  });
  await stream.consumeStream();
  expect(fetchProvider).toHaveBeenCalledOnce();
  const body = fetchProvider.mock.calls[0]?.[1]?.body;
  expect(typeof body).toBe("string");
  expect(JSON.parse(String(body))).toMatchObject({
    input: [
      {
        content: [
          { type: "input_file", filename: "fixture.pdf", file_data: pdfUrl },
          { type: "input_text", text: "Read this fixture." },
        ],
      },
    ],
  });
});

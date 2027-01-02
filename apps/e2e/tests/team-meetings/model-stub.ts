import { createServer } from "node:http";

/**
 * Stands in for the model provider in the browser run, so a draft travels the whole way:
 * browser → API → this server → the API's source checks → browser. No real provider is called.
 *
 * The API reaches it through environment variables only. Start the API with
 * `OPENAI_API_KEY=dummy` and `OPENAI_BASE_URL=http://127.0.0.1:<port>/v1`; the default
 * OpenAI provider of the AI SDK then posts to `/v1/responses` here. The port is
 * `TEAM_MEETINGS_MODEL_STUB_PORT`, 3171 unless set.
 *
 * A request without a queued reply is refused the way a provider refuses an unknown key, which
 * the API turns into `{ "status": "unavailable" }`.
 */
export interface ModelRequest {
  /** The instructions the API sent. */
  system: string;
  /** The records the API sent, as the JSON text of the user message. */
  user: string;
}

export interface ModelStub {
  /** Every request the API made, in order. */
  readonly requests: ModelRequest[];
  /** The text of every reply that was given, exactly as the API received it. */
  readonly replies: string[];
  /** Answers the next request with this value as JSON text. */
  replyNext(reply: (request: ModelRequest) => object): void;
  close(): Promise<void>;
}

export const modelStubPort = Number(process.env.TEAM_MEETINGS_MODEL_STUB_PORT ?? 3171);

/** The text of a message of the Responses API: a string, or parts that each carry text. */
function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part: unknown) =>
      typeof part === "object" && part !== null && "text" in part && typeof part.text === "string"
        ? part.text
        : ""
    )
    .join("");
}

function readRequest(raw: string): ModelRequest {
  const body: unknown = JSON.parse(raw);
  const input: unknown[] =
    typeof body === "object" && body !== null && "input" in body && Array.isArray(body.input)
      ? body.input
      : [];
  const request = { system: "", user: "" };
  for (const message of input) {
    if (typeof message !== "object" || message === null || !("role" in message)) {
      continue;
    }
    const text = "content" in message ? textOf(message.content) : "";
    if (message.role === "user") {
      request.user += text;
    } else if (message.role === "system" || message.role === "developer") {
      request.system += text;
    }
  }
  return request;
}

export async function startModelStub(port = modelStubPort): Promise<ModelStub> {
  const requests: ModelRequest[] = [];
  const replies: string[] = [];
  const queued: Array<(request: ModelRequest) => object> = [];

  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const answer = (status: number, body: object) => {
        outgoing.writeHead(status, { "content-type": "application/json" });
        outgoing.end(JSON.stringify(body));
      };
      if (incoming.method !== "POST" || incoming.url !== "/v1/responses") {
        answer(404, { error: { message: "Not found", type: "invalid_request_error" } });
        return;
      }
      const request = readRequest(Buffer.concat(chunks).toString("utf8"));
      requests.push(request);
      const reply = queued.shift();
      if (!reply) {
        answer(401, {
          error: {
            message: "Incorrect API key provided.",
            type: "invalid_request_error",
            param: null,
            code: "invalid_api_key",
          },
        });
        return;
      }
      const text = JSON.stringify(reply(request));
      replies.push(text);
      answer(200, {
        id: `resp_stub_${requests.length}`,
        object: "response",
        created_at: Math.floor(Date.now() / 1000),
        status: "completed",
        model: "stub",
        output: [
          {
            type: "message",
            role: "assistant",
            id: `msg_stub_${requests.length}`,
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ],
        usage: { input_tokens: 0, output_tokens: 0 },
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  return {
    requests,
    replies,
    replyNext: (reply) => {
      queued.push(reply);
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

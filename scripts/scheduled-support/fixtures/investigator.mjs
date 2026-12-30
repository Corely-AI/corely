import { existsSync, readFileSync } from "node:fs";

// Only known synthetic questions are supported. This fixture has no command or
// network integration, and never derives a filename from the incoming message.
const input = JSON.parse(readFileSync(0, "utf8"));
const inputFields = ["sourceRevision", "locale", "truncated", "reviewerInstructions", "messages"];
if (
  existsSync("/checkout/.git") ||
  existsSync("/checkout/excluded-synthetic.txt") ||
  Object.keys(input).some((name) => !inputFields.includes(name)) ||
  Object.keys(process.env).some(
    (name) => name.startsWith("CORELY_") || name === "DBUS_SESSION_BUS_ADDRESS"
  )
) {
  process.exit(1);
}
const message = input.messages.findLast(({ direction }) => direction === "INBOUND")?.body ?? "";
const code = readFileSync("/checkout/src/schedule.mjs", "utf8");
const test = readFileSync("/checkout/tests/schedule.test.mjs", "utf8");
const guide = readFileSync("/checkout/docs/schedule.md", "utf8");
const match = (text, phrase) => text.split("\n").findIndex((line) => line.includes(phrase)) + 1;
const codeLine = match(code, '"/schedule/upcoming"');
const testLine = match(test, '"/schedule/upcoming"');
const guideLine = match(guide, "**Upcoming**");
const missingFacts = ["Deployed revision and customer account facts were unavailable."];
let result = {
  outcome: "NEEDS_INVESTIGATION",
  reason:
    "Ask a reviewer to identify the product behavior safely. Avoid requesting sensitive values.",
  summary: "The available source and redacted context do not answer this question.",
  confidence: "LOW",
  missingFacts,
  sources: [],
};
if (
  !input.truncated &&
  input.locale === "vi" &&
  message === "Tôi có thể xem lịch đặt sắp tới ở đâu?" &&
  codeLine &&
  testLine &&
  guideLine
) {
  result = {
    outcome: "DRAFT",
    language: "vi",
    body: "Bạn có thể mở mục Lịch rồi chọn Sắp tới để xem các lịch đặt sắp tới.",
    summary: "The pinned synthetic route, test and guide agree on where to find upcoming bookings.",
    confidence: "MEDIUM",
    missingFacts,
    sources: [
      { path: "src/schedule.mjs", line: codeLine },
      { path: "tests/schedule.test.mjs", line: testLine },
      { path: "docs/schedule.md", line: guideLine },
    ],
  };
}
process.stdout.write(JSON.stringify(result) + "\n");

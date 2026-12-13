# 352 — Draft support replies from authorized Knowledge (HELP-04)

## Tracking and outcome

- Issue and parent: [#352](https://github.com/Corely-AI/corely/issues/352), parent
  [EP-HELPDESK / #294](https://github.com/Corely-AI/corely/issues/294). Builds on
  [#350](350-helpdesk-queue-replies.md) and the published-procedure answers from
  [#325](325-cited-knowledge-answers.md).
- Branch and PR base: `294-helpdesk-internal-support-queue` → `development` (shared).
- Promotion gate: bounded maintainer exception; demand **not validated**. See
  [#349](349-helpdesk-support-function-intake.md#promotion-gate).

## What was built

- `POST /copilot/support/tickets/:ticketId/draft` for holders of
  `helpdesk.queue.manage`. `DraftSupportReplyUseCase` (ai-copilot) reuses
  `AnswerKnowledgeQuestionUseCase`: the model selects passage ids from published
  procedures the agent may read; it does not write the reply.
- Input to the model is the ticket title and description only. Internal notes,
  earlier messages and attachments are never sent.
- Citations are then filtered to procedures **the requester** can read, checked
  through the Knowledge owner. A passage the requester could not open is dropped, so a
  draft cannot quote a restricted procedure to them.
- The client composes the draft text from the cited quotes with their source links.
  If nothing usable remains, the result is `insufficient` and the screen says a person
  has to answer; no text is invented.
- Category suggestion: a second model call returns one value from the closed category
  set or nothing. It is a suggestion; the agent applies it with a normal command.
- Nothing is sent automatically. The draft fills the reply box; the agent edits and
  sends it. The reply records `draftOutcome` (`USED` or `EDITED`) in its audit entry,
  which is the only evaluation signal: how often a draft was sent as is or corrected.
  Draft requests are not counted.
- Manual support does not depend on AI. When the model or Knowledge is unavailable the
  draft panel shows an error and the reply box works as before.

## Limits

- No evaluation run against a live model was performed. Tests use a scripted model.
- `draftOutcome` is stored in audit entries only; there is no screen that reports it.
- Draft quality depends on the workspace having published procedures. None are
  shipped.

## Verification

See [#349](349-helpdesk-support-function-intake.md#verification-for-the-whole-change).
Draft-specific tests (`draft-support-reply.spec.ts`, 8): verbatim cited passages with a
closed-set category and nothing sent, notes and earlier replies absent from the model
and Knowledge input, unsupported question deferred to a person, requester-unreadable
procedure dropped, agents of the ticket's workspace only, assistant off or model
failure reported while manual replies work, no category when the model is unsure, and
`draftOutcome` recorded for agent replies only.

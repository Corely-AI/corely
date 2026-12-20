# 786 Assistant stream failures

[Issue #786](https://github.com/Corely-AI/corely/issues/786) follows the [coaching triage](https://github.com/Corely-AI/corely/issues/782). Branch `786-assistant-stream-errors` targets `development`.

## Findings and scope

Production text prompts reached the OpenAI adapter, which reported `insufficient_quota`. An earlier PDF request was rejected for invalid file data. A local adapter reproduction showed the old provider emitting a PDF data URL with `[object Object]` in place of base64. The OpenAI and Anthropic packages now match AI SDK v7's provider protocol.

The browser also aborted a first reply around the thread transition. A chat's controlled route now stays stable through the stream. Successful replies resolve the new route after completion. Empty or failed replies show a localized alert and keep the composer available. No provider settings, budget or credentials changed.

## Verification

Frozen dependency installation passed. Four focused tests passed. One exercised the actual OpenAI request encoder against a mock endpoint, and three covered navigation timing and empty/error UI states. Production checks used synthetic prompts in the existing isolated workspace.

The draft still needs rendered browser evidence on the corrected build. A production rerun requires restored provider quota and a release of both the API and Backoffice changes.

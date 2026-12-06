# 704. Complete a coaching session and request a debrief

[Issue #704](https://github.com/Corely-AI/corely/issues/704)

The assigned coach completes the appointment from the CRM contact and can save a private session note. The client receives the session's debrief questionnaire from Backoffice. A completed appointment retains its delivery deadline and reports debrief delivery and submission status in the CRM contact.

The completion command uses a transaction and a session lock. Delivery retries retain the original one-time form link. The client response uses the existing coaching debrief PDF and the coach note stays exclusively in the assigned-coach history.

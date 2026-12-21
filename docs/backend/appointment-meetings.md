# Appointment meeting links

After a paid coaching booking is confirmed, the assigned coach opens **Booking details** and selects **Set up meeting**. The coach can paste an HTTPS participant link or use their connected Google account to create a Google Meet. Workspace managers can set a manual link. Google events are created in the assigned host’s account.

The guest opens their verified coaching booking status page from the confirmation email. With preparation enabled, the guest can join once the questionnaire and the meeting link are both ready. The ready email opens the same appointment page. Cancelling the booking removes the join action there. For a manually supplied link, the host manages the room with their video provider.

Saving a different manual link queues removal of the original Corely-created event from the host’s Google Calendar. Rescheduling keeps the manual link and updates the appointment time on the guest receipt. Pasting a link to the same Meet room keeps its Calendar event.

Existing checkout snapshots with a configured preparation link can still use it until the host sets up a meeting for the appointment. Booking stores meeting details in workspace-scoped extension storage. The shared host and guest cards live in `@corely/web-features/modules/meetings`. A future Classes session can reuse those cards and the Google Calendar integration while applying its own teacher and learner access rules.

## Roll out preparation settings

Leave `COACHING_APPOINTMENT_PREP_ENABLED=false` while upgrading API instances and background runners. Prep-enabled services and checkout snapshots retain their service-level fallback link during this window. New per-booking meeting setup starts after activation.

After all API instances and background runners support appointment meetings, set `COACHING_APPOINTMENT_PREP_ENABLED=true`. This opens per-booking meeting setup, removes the service-level link field, and omits the fallback from new checkouts. For rollback, use a release that supports the optional field and appointment meeting events.

## Configure Google Meet

1. Enable the Google Calendar API and configure a **Web application** OAuth client. Register `GOOGLE_CALENDAR_OAUTH_REDIRECT_URI`, or `<API_BASE_URL>/integrations/google-calendar/callback` when no override is set. Use the actual API URL, including its path prefix if configured.
2. Set `GOOGLE_CALENDAR_OAUTH_CLIENT_ID`, `GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET`, `WEB_BASE_URL`, and `INTEGRATIONS_SECRET_KEY` or `JWT_SECRET` on the API. Set `GOOGLE_CALENDAR_OAUTH_REDIRECT_URI` or `API_BASE_URL` on the API so it can build the callback URL. Use a separate Calendar OAuth client from CRM mail. The connection requests `openid`, `email`, and `calendar.events.owned`.
3. In an isolated test workspace, confirm a coaching booking. As its assigned coach, open the booking, select **Create with Google Meet** and **Connect Google**, and return to the same appointment. Select **Create with Google Meet** to provision a private calendar event under the host’s account. The guest address is excluded from that event. Corely controls access to the link through the appointment page.
4. Verify that a retry reuses the event, rescheduling updates its time, and cancellation removes it from Google Calendar and hides the join action. On another booking, replace Meet with a different manual link and reschedule. Verify that Google Calendar removes the original event and the verified guest receipt shows the manual link and new time. Verify receipt access both before and after preparation with a test inbox. To revoke consent, remove the connection in the host’s [Google Account connections](https://myaccount.google.com/connections).

Google can return an event before the Meet URL is ready. Corely checks again through the background runtime, and the host can use **Check Google Meet link** or paste a link. Unsigned, cancelled, or ended coaching appointments do not expose a link through the receipt.

[Google Calendar conference data](https://developers.google.com/workspace/calendar/api/guides/create-events) · [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)

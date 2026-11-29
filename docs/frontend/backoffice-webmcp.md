# Backoffice browser task lookup

The WebMCP pilot lets a supported browser agent read a bounded Daily Work summary
from the active Backoffice workspace. It is scoped to the signed-in
`/tasks` page. The summary returns up to 10 visible tasks with titles, status,
due and update times, source links, a retrieval timestamp and an indication that
more items matched. Treat task titles as untrusted record content.

## Local pilot

1. Start the API with `BACKOFFICE_WEBMCP_ENABLED=true`. Start or build Backoffice
   with `VITE_BACKOFFICE_WEBMCP_ENABLED=true`. Both settings default to off.
2. Use a version of Chrome with the native `document.modelContext` API. For
   local verification, enable `chrome://flags/#enable-webmcp-testing` and
   restart Chrome. An HTTPS pilot origin may use Chrome's origin trial.
   [Chrome WebMCP setup](https://developer.chrome.com/docs/ai/webmcp)
3. Sign in to Backoffice and open `/tasks` in a workspace where you can read
   tasks and Tasks and People are enabled. Turn on **Allow browser task lookup**.
4. In the browser's WebMCP inspector, discover `daily_work_list_tasks` and run it
   with `{}` for open tasks or `{"status":"COMPLETED"}` for completed tasks.
   [Chrome WebMCP debugging](https://developer.chrome.com/docs/devtools/application/webmcp)

The tool uses the Backoffice session and server-verified workspace. Backoffice
checks eligibility before registration and periodically while the tool is
enabled. The API verifies authorization again for each lookup. Opt-in lasts
until you turn off the toggle, leave the page, switch workspace or sign out.
Ordinary Daily Work remains usable with WebMCP disabled or unsupported.

To stop the pilot for all Backoffice users, turn off
`BACKOFFICE_WEBMCP_ENABLED` and apply the API configuration. Requests stop
returning task summaries and active tabs drop the registration on their next
check. A Backoffice build with `VITE_BACKOFFICE_WEBMCP_ENABLED=false` also hides
the opt-in. The remote MCP pilot has separate settings.

For local verification and visual evidence, see [#576](../tasks/576-backoffice-webmcp.md).

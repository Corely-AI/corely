# #845 Deal card signals

[Issue #845](https://github.com/Corely-AI/corely/issues/845) is part of [#838](https://github.com/Corely-AI/corely/issues/838). Branch `845-deal-card-signals` targets `development`.

The board shows the customer or company, workspace owner, value, probability, expected close and next scheduled activity. It distinguishes overdue deadlines, deadlines later today, future deadlines and missing or unavailable activity data. A past close date has its own warning. The inactivity label uses the dashboard's ten-day threshold and permitted activity history.

The board reads card context in one bounded request per loaded page. The API limits that read to the requested deals within the current tenant and pipeline. Customer names and activity data require their existing permissions. Mail content remains behind its existing mailbox routes.

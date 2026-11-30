# Expense MCP browser review

Chrome 158.0.8127.88 ran the built Docker Backoffice with local WebMCP flags
`WebMCP,WebMCPTesting`. The English 390 × 844 viewport used a synthetic
workspace admin. The expense list at `/expenses` exposed three native tools
after keyboard opt-in. Native discovery and invocation used a route-mocked
expense API for the UI scenario.

The update tool returned a review link. Backoffice showed the current and
proposed date and amount and kept the two review actions accessible on mobile
at `/settings/mcp-draft-approvals/:id`. The confirmation focused the result
and linked to the expense. A separate simulated permission change returned a
denial and cleared the preview.

- [Current values on mobile](./preview.png)
- [Proposed values and review actions](./preview-actions.png)
- [Confirmation and source link](./confirmed.png)
- [Permission denied](./denied.png)

## Docker API smoke

Chrome used the real Docker Identity, Expenses and finance approval API
with the synthetic expense workspace owner. Native discovery and lookup
worked on `/expenses` after opt-in. Create and update proposals did not change
the stored record until Backoffice confirmation. Each returned link opened
the saved expense. The stored record stayed `DRAFT`, kept the merchant and
EUR currency, and changed from €28.50 to €32.50 and November 25 to November 26.
The mobile update review displayed both merchant names and currency-formatted
amounts before approval.

Switching workspace, leaving the route or logging out removed the tools.
Chrome with WebMCP disabled still opened the regular new-expense form. A
request from the other verified workspace returned 404 without preview data
or a saved link.

- [Create preview and actions, 390 × 844](./real-create-preview.png)
- [Update amounts and actions, 390 × 844](./real-update-preview.png)
- [Confirmed update, 390 × 844](./real-confirmed.png)
- [Other workspace denial, 390 × 844](./real-cross-workspace-denied.png)

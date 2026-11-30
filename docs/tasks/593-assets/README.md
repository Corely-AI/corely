# Invoice MCP browser review

Chrome 158.0.8127.88 ran the built Docker Backoffice with local WebMCP flags
`WebMCP,WebMCPTesting`. The English 1280 × 900 viewport used a synthetic
workspace admin. The invoice list at `/invoices` exposed three native tools
after keyboard opt-in. Native discovery and invocation used a route-mocked
invoice API for the UI scenario.

The update tool returned a review link. Backoffice showed the current and
proposed due date, line quantity and totals before the explicit save action
at `/settings/mcp-draft-approvals/:id`. The confirmation focused the result
and linked to the invoice. A separate simulated permission change returned a
denial and cleared the preview.

- [Current and proposed values](./preview.png)
- [Confirmation and source link](./confirmed.png)
- [Permission denied](./denied.png)

## Docker API smoke

Chrome used the real Docker Identity, Invoices and finance approval API
with the synthetic Invoice Pilot owner. Native lookup and draft proposal
ran while opted in on `/invoices`. The creating proposal left the lookup
unchanged. The updating proposal left the stored draft unchanged. A keyboard
confirmation in Backoffice applied each proposal and the returned link
opened the saved invoice. The record stayed `DRAFT`, used the expected
customer and EUR, and changed from €250.00 to €375.00 after the quantity
increased from 1 to 1.5. The due date moved from December 18 to December 29.
A request from the other verified synthetic workspace returned 404 without
preview data or a saved link.

- [Create preview, 1280 × 900](./real-create-preview.png)
- [Update preview, 1280 × 900](./real-update-preview.png)
- [Confirmed update, 1280 × 900](./real-confirmed.png)
- [Other workspace denial, 390 × 844](./real-cross-workspace-denied.png)

A separate real-browser check verified removal on in-app route exit,
workspace switch and logout. Chrome launched with WebMCP disabled still
opened the regular new invoice form from the invoice list.

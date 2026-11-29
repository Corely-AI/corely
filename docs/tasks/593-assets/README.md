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

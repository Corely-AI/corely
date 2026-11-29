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

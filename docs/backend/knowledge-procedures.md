# Private Knowledge procedures

## Reading current procedures

The Knowledge page searches current publications in the active workspace. Search matches
published titles, page text and attachment names. It returns up to 100 summaries with the
owner, publication version, review date and overdue status. Review is overdue after the
recorded UTC calendar date. The management view is available through `/knowledge/manage`.

Links from operational work use `/knowledge/published/<procedure-id>`. A link follows the
current publication. It stores a procedure identifier and leaves publication text, titles
and version history with Knowledge. The reader and preview recheck workspace membership,
Knowledge access and the current publication. A draft, archived or deleted procedure has no
reader preview. A published attachment has its own reader download path with the same checks.
Task Context and the editable Request draft use these links. A revoked or archived source
appears as unavailable when the Task or Request remains visible.

Search reads the workspace collection directly and returns no cached excerpts. Reader
responses use private no-store caching. The browser excludes Knowledge queries from offline
snapshots and removes older Knowledge entries when restoring a snapshot.

## Cited questions

The Backoffice assistant selects evidence from current published pages. Each citation
contains a verbatim passage, publication version and source link. The answer records
when the source was last checked and flags an overdue review date.

Copilot asks its text model for passage identifiers. Knowledge authorizes the candidate
read and rechecks every selected passage, its version and access after selection. When the
current page cannot confirm the passage, Copilot reports insufficient or changed evidence.
The manual search and published reader remain available when the provider is unavailable.

Knowledge is an authenticated Backoffice collection at `/knowledge`. Install
and enable the Knowledge app through Platform and grant `knowledge.read` to
workspace members who need the current published version. Grant
`knowledge.manage` as well for drafting, publishing and archiving.
The creator's account owns the procedure. Other workspace editors can maintain it
when an owner is unavailable.

Authors choose a plain-text page, HTTP(S) reference, or file of up to 2 MiB.
Every draft has a title and a review date. Publishing creates a versioned
snapshot. An edit after publication leaves the current version available to staff
until the next draft is published. Archive immediately hides the procedure and
its file from ordinary staff reads. Authors and readers see the review date
alongside the current version.

The Knowledge API uses authenticated tenant and workspace context on every read
and write. A file download checks the requested file against the visible snapshot
before serving bytes as an attachment. Documents owns file metadata and object
storage. The Knowledge document prefix restricts file lookup to the owning
procedure download. The browser opens external references directly.

Current state, immutable publication snapshots and replay records use extension
storage. Commands require an idempotency key. Editing, publishing and archiving
also require the revision the author reviewed. Audit records and publication
events commit with the procedure change. The feature uses the existing database
schemas.

## From reviewed customer support replies

A workspace administrator can enable Knowledge and issue suggestions under **Customer support → Settings**.
Designated reviewers then open **Customer support reports**. Reports consider the latest 100 customer
tickets in that workspace and show recurring topics only when at least two eligible tickets match.
The report includes internal ticket references and counts. Engineering drafts contain a generic
topic, the count and a prompt to reproduce with synthetic data. Reviewers can copy these private
drafts for manual handling. Generating suggestions does not use a model or submit external issues.

Creating an article also requires Knowledge management permission. The feature starts with a
plain-text template selected from a current, delivered [#991](https://github.com/Corely-AI/corely/issues/991)
email reply approved by a person. It never copies
customers' message text, names, email addresses, private evidence or case references into the
article. The same approved source opens the same draft. Knowledge stores its provenance separately
from both the article and its readers.

Only current designated support reviewers with Knowledge management permission can view or edit
an unpublished support draft. Draft edits reject known private contact details and ticket references.
A published version remains visible to workspace Knowledge readers while any new draft stays private.

Review the draft and explicitly confirm publication for Knowledge readers in the current workspace.
Publication rechecks the approved reply and conversation as well as both apps' permissions. If a
new customer message, source withdrawal, changed approval or access loss invalidates the source,
the draft cannot be published. Refresh the report for the current source, or archive the draft.
If the exact approval already committed, an authorized retry can recover the published version.
Turning suggestions off stops report and draft actions. Existing published articles remain under
the normal Knowledge lifecycle and can be archived through Knowledge if their guidance needs to
be withdrawn.

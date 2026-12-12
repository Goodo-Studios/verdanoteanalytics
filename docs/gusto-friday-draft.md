# Verdanote Friday Gusto draft

The production lead owns this planned Zapier workflow, pending mailbox connection and live verification.

1. Schedule Friday morning in America/Los_Angeles. Use Zapier Webhooks GET to the project's `/functions/v1/gusto-pending` with a dedicated staff read key in the protected x-api-key field.
2. Stop on a failed request. If `incomplete` is positive, the production lead reviews missing names, email addresses, contract URLs or start dates in Tracking. A missing draft means no Gmail action. Review unresolved Gusto import exceptions before enabling the schedule.
3. Continue only when `draft.body` exists. Use Gmail Create Draft in the production lead's connected mailbox. Set the approved recipient directly in Zapier. Map `draft.subject` and plain-text `draft.body`. Each creator email gets one line with any distinct contracts. The production lead checks the recipient and content and sends manually.
4. Before a retry check that week's Drafts for an existing copy. Compare one Friday with the existing sheet workflow and confirm the production lead can open the draft. Keep the sheet running until the lists agree. Verify an empty list creates no draft.

-- US-045 follow-up: the asset status mapping follows the creator status rule.
--
-- Goodo's rule (company policy goodo-studios-creator-statuses-and-ugc-contract): a creator video goes
-- Ready for Creator, then Shooting client, then the Creator Success Manager reviews the footage, and
-- only an approved review sets Ready for Editing Queue. Ready to Edit is not used.
--
-- So a Footage received date and a Tracking status of "needs review" no longer move the ClickUp
-- asset: the asset stays where it is until Ellie sets the row to sent to queue or footage approved.
-- The strings were checked against the ClickUp API (Project View list 1800620000001410, 2026-12-18):
-- "ready for creator", "shooting client" and "ready for editing queue" exist as written.
--
-- Remaining mapping: footage due, ready for creator; Shooting, shooting client; sent to queue and
-- footage approved, ready for editing queue; shoot footage uploaded, ready for editing queue (US-024).
--
-- No explicit transaction: the Verdanote migration runner handles that.

delete from public.creator_asset_status_map where tracking_state in ('footage received', 'needs review');

comment on table public.creator_asset_status_map is
  'US-045: the one mapping from a Tracking row (its Status) or a shoot action to the single ClickUp asset status. Follows the creator status rule: no ready to edit, only an approved review reaches ready for editing queue. Staff read; builders edit.';

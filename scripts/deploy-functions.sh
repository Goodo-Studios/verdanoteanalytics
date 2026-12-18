#!/usr/bin/env bash
# Deploy all Supabase edge functions.
# Run this after ANY change to supabase/functions/_shared/ — every function
# that imports a shared file must be redeployed to pick up the new snapshot.

set -euo pipefail

cd "$(dirname "$0")/.."

# Always name the target project. Without --project-ref the CLI deploys to whichever project this
# checkout happens to be linked to, which can be production when staging was meant (or the reverse).
if [[ -z "${SUPABASE_PROJECT_ID:-}" ]]; then
  echo "SUPABASE_PROJECT_ID is not set. Set it to the project ref you mean to deploy to, for example:" >&2
  echo "  SUPABASE_PROJECT_ID=<project-ref> ./scripts/deploy-functions.sh" >&2
  echo "Nothing was deployed." >&2
  exit 1
fi

FUNCTIONS=(
  accounts
  account-taxonomy
  ad-preview
  ai-chat
  analyze-creative
  api
  gusto-pending
  apify-debug
  preview-capture
  preview-capture-drain
  backfill-daily-history
  backfill-destination-key
  backfill-launch-dates
  backfill-play-curves
  backfill-post-urls
  backfill-video-length
  backfill-retag
  backfill-ai-tags
  backfill-thumbnail-storage-path
  creative-rotation
  cache-creative-image
  creative-library
  creative-media-archive
  cleanup-stuck-media
  cleanup-stuck-syncs
  clear-media-cache
  client-decision
  client-invite
  client-insights
  cluster-creatives
  creative-embed
  drain-media-queue
  refresh-media-queue
  competitor-ads
  entity-report
  creatives
  enrich-thumbnails
  ingest-client-progress
  ingest-reviews
  landing-pages
  leaderboard
  matrix
  portfolio
  public-link
  shot-check
  shipment-watch
  public-apply
  cleanup-application-uploads
  refresh-thumbnails
  reports
  resolve-destinations
  sadie-read
  scheduled-reports
  scheduled-sync
  scrape-ad
  send-digest
  settings
  spend-diagnostic
  sync
  sync-clickup-tasks
  clickup-os-sync
  clickup-webhook
  clickup-writeback
  clickup-connection
  run-slack-jobs
  shoot-calendar-sync
  gmail-drafts
  creator-needs-post
  fireflies-transcript
  push-brief-to-clickup
  clickup-folders
  invite-user
  meeting-recaps
  generate-prop-list
  generate-gear-list
  brain-ask
  ad-studio-generate
  ad-studio-reference-describe
  ad-studio-reference-import
  ad-studio-reference-search
  agent-evaluations
  integration-health
  system-health-check
  transcribe-ad
  user-management
  vault-analyze
  vault-embed
  vault-extract
  vault-extract-webhook
  vault-frame-analyze
  vault-save
  vault-save-creative
  vault-search
  vault-share-item
  vault-status
  vault-transcribe
  webhooks-dispatch
  write-brief
)

TOTAL=${#FUNCTIONS[@]}
PASSED=0
FAILED=0
FAILED_NAMES=()

echo "Deploying $TOTAL edge functions..."
echo ""

for fn in "${FUNCTIONS[@]}"; do
  if supabase functions deploy "$fn" --yes --project-ref "$SUPABASE_PROJECT_ID" 2>&1; then
    echo "✓ $fn"
    ((PASSED++)) || true
  else
    echo "✗ $fn FAILED"
    ((FAILED++)) || true
    FAILED_NAMES+=("$fn")
  fi
done

echo ""
echo "─────────────────────────────────────"
echo "Results: $PASSED/$TOTAL deployed"

if [[ $FAILED -gt 0 ]]; then
  echo "Failed: ${FAILED_NAMES[*]}"
  exit 1
fi

echo "All functions deployed successfully."

# Switch on ad analysis for an account

Who: a builder, once per client account. Strategists never do this.

What it gives the strategist: every ad in the account gets an analysis status, the three hook
columns (Hook said, Hook shown, Hook text), real video length, a pain point and a promise in
the Creatives table.

## 1. Switch the account on

Run this in the Verdanote database (replace the account id):

```sql
UPDATE public.ad_accounts
   SET creative_analysis_enabled = true,
       media_backfill_enabled   = true
 WHERE id = 'act_XXXXXXXXXXXX';
```

Accounts with `creative_analysis_enabled = false` (the default) are never analyzed, so they
cost nothing. There is no switch in the app on purpose.

### Does analysis need media caching (`media_backfill_enabled`)?

Analysis reads cached media only; it never calls Meta.

- Ads synced after the account is connected are queued for media caching by the sync itself,
  whatever `media_backfill_enabled` says. New ads are analyzable without it.
- `media_backfill_enabled` turns on the self-healing job that re-caches media for ads synced
  earlier or whose first caching failed. It is `false` by default for accounts added after
  2026-07-21.
- An ad whose video is not cached has no video file to transcribe, so it is analyzed like a
  static image from its thumbnail: no transcript and an empty Hook said column.

So turn on both. Analysis alone works for new ads; for the existing history, turn on media
caching too and give it time to finish before judging the hook columns.

## 2. What happens next (no manual step)

- A cron job pokes `analyze-creative` every 2 minutes. It picks the next switched-on account
  with pending ads and drains it, so a newly synced ad is analyzed within a few minutes of the
  sync finishing.
- Ads already in the account when you switch it on are `pending` and are picked up the same
  way (backfill). No re-sync is needed.
- An error puts the ad back to `pending` and it is tried again, up to 3 tries in total. After
  the third failure it shows as `Failed`, with the reason on hover and in `analysis_error`.
- Spend per account is capped (`creative_analysis_spend.cap_usd`, default 10 USD). At the cap
  the account stops until you raise it:

```sql
UPDATE public.creative_analysis_spend SET cap_usd = 25 WHERE account_id = 'act_XXXXXXXXXXXX';
```

## 3. Check progress

```sql
SELECT analysis_status, count(*)
  FROM public.creatives
 WHERE account_id = 'act_XXXXXXXXXXXX'
 GROUP BY 1 ORDER BY 2 DESC;

SELECT ad_id, analysis_error FROM public.creatives
 WHERE account_id = 'act_XXXXXXXXXXXX' AND analysis_status = 'failed' LIMIT 20;
```

Retry the failed ads after fixing the cause (this resets their tries):

```sql
UPDATE public.creatives SET analysis_status = 'pending'
 WHERE account_id = 'act_XXXXXXXXXXXX' AND analysis_status = 'failed';
```

## 4. One-time backfills (one account at a time, they spend AI credits or call Meta)

All three are service-role calls. Run them from the repo folder with the project's service
role key supplied by `hq secrets exec`, never pasted into a command.

Video length for ads synced before the length column existed (Meta video length). It reads the
account's video library from Meta once and fills every ad it finds. Call it again if the answer
says `done: false`:

```
POST /functions/v1/backfill-video-length   {"account_id": "act_XXXXXXXXXXXX"}
```

Videos that are not in the account's library (Page-owned videos) stay empty here and get their
length from the transcription the next time they are analyzed. The answer lists how many.

Pain point and promise for ads that were analyzed before those fields existed. It asks only for
the two new fields from the stored analysis (the image for a static), leaves the hook fields,
framework and transcript untouched, and charges the same per-account budget. Repeat until
`remaining` is 0:

```
POST /functions/v1/analyze-creative   {"account_id": "act_XXXXXXXXXXXX", "backfill": "pain_promise", "limit": 50}
```

Ads whose answer was genuinely "no clear pain point" are marked checked, so they are not paid
for twice.

## 5. Switch an account off

```sql
UPDATE public.ad_accounts SET creative_analysis_enabled = false WHERE id = 'act_XXXXXXXXXXXX';
```

Ads already analyzed keep their results. Pending ads simply wait.

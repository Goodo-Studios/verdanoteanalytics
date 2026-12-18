# Staging

Staging is a full second copy of Verdanote with its own database, its own logins and its own site. Work is built and checked there first. Production only changes when `staging` is released to `main`.

| | Production | Staging |
|---|---|---|
| Site | www.verdanote.com | staging.verdanote.com (password protected) |
| Supabase project | `gwyxaqoaldnaavkjqquv` | `mnvcksbhbvypuiwozvct` (`verdanote-staging`) |
| Vercel project | `verdanoteanalytics` | `verdanote-staging` (team goodo-studios) |
| Git branch | `main` | `staging` (long-lived) |
| CI job on push | `deploy-functions` | `deploy-staging` |
| GitHub secrets | `SUPABASE_*`, `VITE_*`, `PLAYWRIGHT_*` | `STAGING_*` only |

## What staging is protected from

Staging logins live in a separate Supabase project, so a staging account can never sign in to production and a client can never reach staging by mistake.

Nothing in staging reaches real people or real outside accounts:

- **Scheduled jobs are off.** Migrations create pg_cron jobs. After every staging push, `scripts/staging-lockdown.sql` removes all of them and fails the run if any remain.
- **Production URLs are rewritten.** Some migrations hard-code the production function URL inside database functions. The same script rewrites them to the staging project and fails the run if any reference to production is left.
- **Outside accounts are not connected.** The staging project has no Meta, Slack, Resend (email), Apify, Deepgram, Anthropic or OpenRouter secrets. Server functions that need them fail or skip. Verdanote calls no outside task system other than ClickUp. Attio has no Verdanote server function today. Fireflies has one, `fireflies-transcript` (staff, read-only); staging has no `FIREFLIES_API_KEY`, so it answers 503 there and makes no request. If a later change adds a key to staging, use a test workspace only, never a real one. ClickUp has two. `sync-clickup-tasks` only reads (GET). `push-brief-to-clickup` (staff) writes a brief into an empty asset task or a new one, from the "Push to ClickUp" and "Create brief in ClickUp" buttons. A new task is created with the ClickUp task type "Asset": the function looks the type up by name (`GET /team`, then `GET /team/{id}/custom_item`, read-only) and sets `custom_item_id`; if the type cannot be found it creates the task without a type and the answer carries a note that the dialog shows. A task that already exists keeps its type. The id in the workspace at the time of writing is 1001, but it is never hard coded. **ClickUp is read-only on staging.** Matthew decided on 2026-11-11 that staging gets the real `CLICKUP_API_TOKEN` with as much read access as possible, so the Goodo OS work can be built against real task data (real client task names are therefore in staging; client logins still see only their own client's rows). Writes are blocked in code by `_shared/clickup-write-guard.ts`:

- On the staging project (detected by its project ref in `SUPABASE_URL`, so no flag is needed and none can switch it off), or anywhere `CLICKUP_WRITES=off` is set, `push-brief-to-clickup` answers 403 with `read_only: true` and sends no POST or PUT. Reading (`list`) still works. Tests in `push-brief-to-clickup/index.test.ts` cover it.
- To lift the block for one test list in stage 4, set `CLICKUP_WRITE_ALLOWED_LIST_IDS` on the staging project to that list's id (comma separated for more). Every other list stays blocked. Never put a client's Project View list in it.
- Any new function that writes to ClickUp must call `clickUpWritePolicy` and `mayWriteToList` before writing, and add a staging test like the ones above.

Scheduled jobs are still removed on staging, so the ClickUp copy does not refresh by itself there. Run it by hand after a deploy (staff or service-role call to `sync-clickup-tasks`).

### OS-007: every ClickUp task copied into os_tasks

Migration `20261120080001_os_clickup_live_copy.sql` and two functions copy every task of the three Goodo ClickUp spaces (Client Operations, Production Team, Social Media Plan) into `os_tasks`. Both only read ClickUp (GET); neither calls the write guard because neither writes.

- `clickup-os-sync` (service role only, body `{"mode":"full"}` or `{"mode":"nightly"}`): walks every folder and list, upserts by `clickup_task_id`, adds unknown statuses with stage `Other`, reads comments, and records the run in `os_sync_runs`. Nightly first records every field where the app differs from ClickUp in `os_sync_discrepancies`. Rows whose ClickUp task is gone are deleted only after a clean walk. Ending clients (Cattasaurus, Marek, Miracle, Royo folders) are imported with `read_only = true`; only the service role can change or delete those rows. Creator and social tasks have no client; clients never see them, nor meeting-call or guideline tasks.
- `clickup-webhook` (no JWT; checks `X-Signature` against `CLICKUP_WEBHOOK_SECRET`, 401 otherwise): applies one task per ClickUp event, `taskDeleted` removes the row unless it is read-only.
- "stuck" in ClickUp sets `is_stuck` with the reason "Stuck in ClickUp" and keeps the last real status; `raw_status` holds the ClickUp value.
- **Schedule:** the migration creates the cron job `clickup-os-sync-nightly` (07:30 UTC). On staging the lockdown script removes it, by design, so staging is refreshed only by hand (`{"mode":"full"}` with the service role key) and by the webhook if one is registered for the staging URL.
- **Webhook:** `node scripts/register-clickup-webhook.mjs` lists the team's webhooks (dry run). With `--create` and `WEBHOOK_SECRET_OUT=<file>` it creates the team webhook for `WEBHOOK_ENDPOINT` if none exists and writes the signing secret only to that file. Set it with `supabase secrets set CLICKUP_WEBHOOK_SECRET=...`, then delete the file. Registering the webhook only reads tasks; it changes nothing in ClickUp's tasks.
- Tests: `supabase/tests/os_clickup_live_copy_test.sql`, `supabase/functions/_shared/os-task-map.test.ts`, `supabase/functions/clickup-os-sync/index.test.ts`, `supabase/functions/clickup-webhook/index.test.ts`, `src/test/registerClickupWebhook.test.ts`.

### OS-017: app changes written back to ClickUp (off by default)

Migration `20261130080001_os_clickup_writeback.sql` queues every status, due date, strategist, producer and editor change, comment and client decision made in the app in `os_clickup_outbox`. Migration `20261207080002_os_task_clickup_fields.sql` adds four more kinds to the same queue (see "What the task modal queues" below). Changes written by the ClickUp sync or webhook (service role) are never queued. The function `clickup-writeback` (service role only, every minute from the cron job `clickup-writeback-every-minute` in production; staging has no cron) sends them.

**Write-back is off.** Nothing in the repo, CI or the deploy scripts turns it on. While off, each run marks queued rows `held` and does not call ClickUp. Integration health shows "Write-back is off" to builders, with the counts, failures and clashes.

To turn it on for one test list (Matthew's call, not done yet):

1. Pick a ClickUp test list that is not a client's Project View list, and note its id.
2. Set both secrets on the functions of the project you are testing (Supabase dashboard, Edge Functions, Secrets, or `supabase secrets set ... --project-ref <ref>`):
   - `CLICKUP_WRITEBACK_ENABLED=true`
   - `CLICKUP_WRITEBACK_LIST_IDS=<list id>` (comma separated for more; empty means every row is held)
3. On staging, also set `CLICKUP_WRITE_ALLOWED_LIST_IDS=<same list id>`; the staging write guard holds every other list whatever the two values above say.
4. Redeploy `clickup-writeback` so it reads the new secrets. On staging there is no cron: call it by hand with the service role key (`POST /functions/v1/clickup-writeback`).

To turn it off again, unset `CLICKUP_WRITEBACK_ENABLED` (or set it to anything but `true`) and redeploy. Rows held while it was off stay held; they are not sent later.

How it behaves when on: a change older than ClickUp's own last change to the same field is a clash, ClickUp's value is kept and the app row takes it; a later app change is written. Both are logged in `os_clickup_clashes`. A failed write retries after 1, 5, 15 and 60 minutes, then shows as failed. A 429 waits for ClickUp's reset time. The webhook ignores the echo of our own write, and our own comments are never imported back. Client decisions are written as a ClickUp comment; the status is not moved by a decision.

#### What the task modal queues (still off)

The task modal (My work and Work rows) shows everything ClickUp holds for the task and edits it in place. The sync and webhook now also store the markdown description, priority, start date, tags, creator, creation date, time estimate and every custom field (`os_tasks.clickup_fields`, one entry per field with its type, canonical text and choices). The task reads for the sync and webhook ask ClickUp for `include_markdown_description=true`. Staff only: clients read no `os_tasks` row and `os_client_task_cards()` returns none of the new columns.

An edit made in the app is queued in `os_clickup_outbox` when the task comes from ClickUp, is not read-only, and the change is made by a signed-in user (not by the sync):

| Edit in the modal | Queued kind and field | Written to ClickUp as |
| --- | --- | --- |
| Status | `status` | `PUT /task/{id} {status}` (existing) |
| Due date | `due_date` | `PUT /task/{id} {due_date}` (existing) |
| Strategist, producer, editor | `assignees` | people field add / remove (existing) |
| Brief (ClickUp description) | `description` | `PUT /task/{id} {markdown_description}` |
| Priority | `priority` | `PUT /task/{id} {priority: 1..4 or null}` |
| Start date | `start_date` | `PUT /task/{id} {start_date}` |
| Any text, link, email, phone, number, currency, date, drop-down or checkbox custom field (content type, link to asset, hooks, brief type, brief due, cut dates, edit due, production date, brief handed off and any other) | `custom_field`, field `cf:<ClickUp field id>` | `POST /task/{id}/field/{field id} {value}`, or `DELETE` of the value when cleared |

Not queued: tags, creator, creation date, time estimate, list and ClickUp assignees (shown only), and custom fields of the people, label, task, attachment, formula or rating types (shown, not edited). Comments and client decisions are queued as before.

All of the guards above are unchanged: every row is held while `CLICKUP_WRITEBACK_ENABLED` is not `true`, only lists in `CLICKUP_WRITEBACK_LIST_IDS` are written, the staging write guard applies, ClickUp is read first so a later change in ClickUp wins a clash, and a webhook event keeps the app's value for any field with a change still waiting. **Write-back is still off.** Nothing in this change sets a secret, turns it on or calls ClickUp.

Deploy order: apply migration `20261207080002_os_task_clickup_fields.sql` before deploying `clickup-os-sync` and `clickup-webhook`, because they now write the new columns and an upsert to a database without them fails.

Tests: `supabase/tests/os_clickup_writeback_test.sql`, `supabase/tests/os_task_clickup_fields_test.sql`, `supabase/functions/_shared/os-clickup-writeback.test.ts`, `supabase/functions/clickup-writeback/index.test.ts`, the OS-017 cases in `supabase/functions/clickup-webhook/index.test.ts`, `src/test/clickupWritebackSection.test.tsx`, `src/test/taskModalFields.test.tsx`, `src/test/taskFields.test.ts`, `src/test/taskEditHooks.test.tsx`. None of them calls ClickUp.
- **The site is behind a password.** `middleware.ts` asks for a shared password when the Vercel project has `STAGING_SITE=1`. If the password variable is missing it answers 503 instead of opening up. On production the file does nothing.
- **Test logins only.** The four logins below are made up and exist only in staging. The demo ad account `act_demo_glowdrip` comes from `scripts/seed-demo-account.mjs`, and the `demo-` clients from `scripts/seed-staging-dashboard.mjs`.
- **Staging holds real old-dashboard rows.** Before step 5a, rows were loaded from the old dashboard into staging, with no recorded run: 27 clients (the `demo-` ones included), 816 creators (796 email addresses), 253 creator assignments, 30 approval boards (their tokens still open live boards on the old dashboard), 80 applications, 20 shoots and 4 staff `app_users` rows, plus actor and applicant rows with emails, phone numbers and shipping addresses. They are staff only: client logins read none of them (pgTAP and both wall scripts check it). No Verdanote production data is copied into staging. Whether to keep these rows or remove them and keep only the `demo-` clients is open decision 10 in the plan; nothing has removed them.

### US-040: a Google Calendar event per shoot (off until connected)

Each shoot gets one event on the shared Goodo Studios Google Calendar with the date, call time, location and the call sheet link; it moves when the shoot moves and goes away when the shoot is deleted (cancelled). The function is `shoot-calendar-sync`: the app calls it for one shoot right after a shoot is added, changed or deleted (`src/features/dashboard/shootCalendarSync.ts`), and the cron job `shoot-calendar-sync-every-10-minutes` (migration `20261221110001`, production only) runs `{"sweep":true}` to catch call sheet and schedule edits and to delete events of deleted shoots. `shoots.google_calendar_event_id` holds the event id.

**US-053 (decision "on", Matthew 2026-12-17): the shoot's time blocks are the one schedule.** Each block has a time range and the talent and crew attached to it. The live call sheet, the talent page and the calendar event all read the schedule from those blocks. The event description lists the blocks with their people, and its end is the end of the last block. Creating, moving or deleting a block syncs its shoot at once (`updateBlock` and `deleteBlock` in `productionApi.ts`). Verdanote is the source of truth: the function compares the event's title, location, description, start and end with what it would write, and a direct edit in Google Calendar is put back on the next sync (at most 10 minutes) and logged on the shoot (`shoot_calendar_log`, kind `overwritten`, with the fields changed). A failed Google call is stored on the shoot (`shoot_calendar_state.error`), shown on the Production calendar card, logged once per new message, and retried by the sweep; the next success clears it. The first sweep after this ships rewrites every existing event once, because the description now lists the schedule.

**US-058: on-set check with the strategist.** Each shot on the public call sheet has "Check with strategist": a short question and an optional photo. The `shot-check` function (public, call sheet link token, same rules as `public-link`) saves the check once (the phone makes the check id, so a retry is the same check), uploads the photo to the private `shot-checks` bucket, and posts the shot, the question and a 7-day signed photo address to a Slack channel. Anyone answering in that thread is the strategist: the page polls the function, which reads the thread (`conversations.replies`, at most every 15 seconds per check) and saves the first human reply on the check and as a call sheet note linked to the shot's asset. The phone shrinks the photo to about 200 KB, retries a send three times with growing waits, and keeps an unsent question in localStorage until the phone is back online. A check nobody answered stays open and says so. Config, with nothing sent to Slack until all three are set: the function secrets `SLACK_BOT_TOKEN` (scopes `chat:write` and `channels:history`, plus `groups:history` for a private channel) and `SLACK_SHOT_CHECK_CHANNEL_ID` (the channel id, not its name; the bot must be in the channel), and the `outbound_switches` row `shot_check_slack` set to enabled. Until then a check is saved and the page says Slack is not set up. After setting a secret, force a redeploy of `shot-check`. A Slack answer that is unclear ("unknown") can leave a check posted twice on retry; Slack has no idempotency key for posting. Tests: `supabase/functions/shot-check/index.test.ts`, `_shared/shot-check.test.ts`, `src/test/shotCheck.test.tsx`, `supabase/tests/shot_checks_test.sql`.

It uses the same event keys as the old dashboard's job (HQ `companies/goodo-studios/scripts/google-calendar/sync_shoot_calendar.py`, cron every 20 minutes), so it takes over the existing events instead of adding a second one per shoot. It only changes or deletes events that carry its fingerprint key.

**It is off.** Two locks, both needed:

1. Secrets on the production functions: `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REFRESH_TOKEN` (an OAuth refresh token with the `calendar.events` scope for a Google account that can edit the calendar) and `GOOGLE_CALENDAR_ID` (the shared calendar's id). Without them the function answers `not_configured` and lists what is missing. Redeploy `shoot-calendar-sync` after setting them.
2. The switch: `insert into public.outbound_switches (name, enabled, note) values ('shoot_calendar_sync', true, 'Google Calendar event per shoot') on conflict (name) do update set enabled = true;`. Until then it answers `switch_off`.

Turn the old job off first (remove its line from the HQ crontab): both write to the same calendar and would undo each other. To check after turning it on, call the function with the service role key and `{"sweep":true}`; it answers how many events it created, updated, left alone and deleted. Turn off: set the switch row to `enabled = false`.

## Test logins

All use the shared test password stored in the goodo-studios vault as `STAGING_TEST_PASSWORD`.

| Email | Role | Sees |
|---|---|---|
| builder@staging.verdanote.test | builder (staff) | everything |
| employee@staging.verdanote.test | employee (staff) | staff pages, not admin |
| client-a@staging.verdanote.test | client | only the demo ad account |
| client-b@staging.verdanote.test | client | nothing (no accounts linked) |

Recreate or reset them with `scripts/seed-staging-users.mjs`. It refuses to run against production.

The site password is `STAGING_GATE_PASSWORD` in the vault (user name `staging`).

## How work flows

1. Build each piece on its own branch and open a pull request into `staging`.
2. Merging into `staging` runs CI. The `deploy-staging` job applies database changes (staging only; production migrations stay manual), runs the lockdown script, ships all server functions and smoke tests them, all against the staging project only.
3. Ship the staging pages by hand, the same way production pages are shipped. From a clean checkout of the `staging` branch linked to the `verdanote-staging` Vercel project: `vercel deploy --prod`. The Vercel GitHub app is not installed for this repo, so there is no automatic page deploy.
4. Check the piece on staging. Run the client wall check (below).
5. Normal fixes keep going to `main`. Merge `main` into `staging` weekly so the two do not drift.

`deploy-staging` reads only `STAGING_*` secrets. Before it does anything it stops if any of them is empty, if the project id equals the production id, or if the URL does not match the project id. Pushes to `main` still run `deploy-functions` against production exactly as before (server functions only, no migrations). The production E2E job does not run for `staging` pushes or for pull requests into `staging`. A separate job, `e2e-staging`, runs browser tests against the deployed staging site after `deploy-staging` (see "Browser tests on staging").

## Client wall check

Run after every change that touches staff pages, tables or server functions:

```bash
hq secrets exec --company goodo-studios --only STAGING_SUPABASE_URL,STAGING_SUPABASE_ANON_KEY,STAGING_TEST_PASSWORD -- node scripts/staging-client-wall-check.mjs
```

It signs in as the test staff user and both test clients and confirms that clients only read their own rows and linked accounts, and that a client token is refused by a staff-only server function. Every new staff table needs its own client-blocking rule and a line in this script.

### The full client wall

The wall has six parts. Parts 1, 2 and 6 run on every change in CI (`supabase test db`). Parts 3 to 5 run against staging, and so does the HTTP check for part 6 (`scripts/staging-function-grants-check.mjs`).

| # | What it checks | Where | How to run |
|---|---|---|---|
| 1 | Every table in `public` has row rules on. Fails and names the table if not. | `supabase/tests/rls_enabled_on_all_tables_test.sql` | `supabase test db` (CI) |
| 2 | No policy gives signed-in users open access (`using (true)`, `auth.uid() is not null`, `auth.role() = 'authenticated'`) outside an allow-list. Today the allow-list is `creative_type_menu` only. | `supabase/tests/no_open_policies_test.sql` | `supabase test db` (CI) |
| 2b | A test client reads every table and sees only rows of its own account or user. Writes a filler row for another account in each table first, so an open table shows up as a leak. | `supabase/tests/client_reads_only_own_rows_test.sql` | `supabase test db` (CI) |
| 3 | A test client token is refused by every server function that handles staff data, every internal function and every secret-gated function. Also checks that client B cannot read the demo account, and that builder and employee are accepted where they should be. | `scripts/staging-client-wall-functions.mjs` | the command below |
| 4 | Every function directory is classified in `supabase/function-access.json`, and each class has the gate its name says. A new function fails CI until it is classified. | `src/test/functionAccessManifest.test.ts` | `npm test` (CI) |
| 5 | A client cannot load any staff page, and the employee login reaches them. Unit level (route table) and in a real browser. | `src/test/StaffArea.test.tsx`, `src/test/StaffMenu.test.tsx`, `e2e/staff-area.spec.ts` | `npm test`, and the Playwright command below |
| 6 | No `SECURITY DEFINER` function in `public` is executable by `anon` or `authenticated` unless it is on the allow-list in the test (browser calls, row-rule helpers, staff area functions that check `has_role(auth.uid(), ...)` in their body). Includes a self-test. The staging script calls every function the REST API exposes as `anon` and as client B (no linked accounts) with inert arguments and requires permission denied from each, plus positive controls (service role, builder, client A on its own account). | `supabase/tests/security_definer_grants_test.sql`, `scripts/staging-function-grants-check.mjs` | `supabase test db` (CI), and the second command below |

```bash
hq secrets exec --company goodo-studios --only STAGING_SUPABASE_URL,STAGING_SUPABASE_ANON_KEY,STAGING_TEST_PASSWORD -- node scripts/staging-client-wall-functions.mjs
```

Public links have their own anonymous check (`scripts/staging-public-link-wall-check.mjs`). It makes throwaway clients, people and links, calls the `public-link` function as a stranger (no token, wrong token, malformed, other link's token, wrong link type, revoked, expired, oversized) and as a client login, tries to read the link tables and call the link database functions directly, and deletes everything it made:

```bash
hq secrets exec --company goodo-studios --only STAGING_SUPABASE_URL,STAGING_SUPABASE_ANON_KEY,STAGING_SUPABASE_SERVICE_ROLE_KEY,STAGING_TEST_PASSWORD -- node scripts/staging-public-link-wall-check.mjs
```

```bash
hq secrets exec --company goodo-studios --only STAGING_SUPABASE_URL,STAGING_SUPABASE_ANON_KEY,STAGING_SUPABASE_SERVICE_ROLE_KEY,STAGING_TEST_PASSWORD -- node scripts/staging-function-grants-check.mjs
```

A new database function that the browser must call needs `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO authenticated, service_role` and an entry in the allow-list of `security_definer_grants_test.sql`, plus a check on who is asking inside the function. A function that only edge functions or cron call needs the revoke and `GRANT EXECUTE ... TO service_role`.

The browser check starts a local copy of the pages that talks to the staging project. Set these before `npx playwright test e2e/staff-area.spec.ts`: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the staging project, `PLAYWRIGHT_CLIENT_EMAIL`/`_PASSWORD` for `client-a@staging.verdanote.test`, and `PLAYWRIGHT_EMPLOYEE_EMAIL`/`_PASSWORD` for `employee@staging.verdanote.test` (plus the existing `PLAYWRIGHT_TEST_*` for the builder). Take the values from the vault. Never type them into a file.

Adding a function: add it to `supabase/function-access.json` with its class. Adding a staff page: add its path to `STAFF_PAGES` in `src/test/StaffArea.test.tsx` and to `STAFF_PATHS` in `e2e/staff-area.spec.ts`. Adding a staff table: enable row rules and write a policy that names `builder` or `employee` in the same migration. The three database tests then cover it with no edit.

## Browser tests on staging

`e2e-staging/` holds Playwright tests that run against the deployed staging site (`https://staging.verdanote.com`), not a local copy. They run after the staging deploy, never before it, in the CI job `e2e-staging` (`needs: [deploy-staging]`, staging pushes only), and by hand with `npm run test:e2e:staging`. They are separate from `e2e/`, which the production E2E job runs against a local build.

| Spec | What it checks |
|---|---|
| `staff-menu.spec.ts` | As the builder: the seven menu items are there; every section opens, lists its tabs (all except the hidden pages in `src/lib/hiddenPages.ts`, which it checks are absent); every tab (read from `src/lib/sections.ts`, so a new tab is covered without an edit) shows a page heading and logs no console error |
| `staff-tools.spec.ts` | The client switcher changes the client and keeps it on the next page; Ctrl+K opens the search, finds a page and opens it; Escape closes it |
| `client-view.spec.ts` | As client A: exactly the five client items, no switcher or search; every staff route (the clients list, a client hub, Work, the first tab of each section, Admin pages) lands on the client home; the pipeline page shows a cycle group (with "N of M delivered") or the empty state |

Rules the tests follow: no fixed waits (they wait for a heading, a URL or a control), one worker, one retry in CI. Console errors count unless they are on the short allow-list at the top of `e2e-staging/support.ts` or `KNOWN_ON_TAB` in `staff-menu.spec.ts`, each with its reason. Two are listed today, both found by these tests: the CSP in `vercel.json` blocks the Google Fonts stylesheet that `index.html` loads (every page), and blocks a `data:` image fetch on Creative > Creatives. The browser's own "Failed to load resource ... 4xx/5xx" lines are ignored, because staging has no ClickUp, Slack, Fireflies or Resend keys on purpose and a few functions answer 503 there.

The tests refuse to run against production (`playwright.staging.config.ts` throws if the address is `verdanote.com`, `www.verdanote.com` or a `verdanoteanalytics` host).

Sign-in uses the fixed staging logins in the table above and one shared password. To run by hand: `hq secrets exec --company goodo-studios --only STAGING_TEST_PASSWORD,STAGING_GATE_PASSWORD -- npm run test:e2e:staging`. Without `STAGING_TEST_PASSWORD` every test skips with a message that names it.

In CI the job reads two repository secrets that someone with access to the repository settings has to add: `STAGING_TEST_PASSWORD` and `STAGING_GATE_PASSWORD` (same values as the vault secrets of the same names). Until both exist the job passes with a warning, "Staging browser tests skipped", that names what is missing, and runs nothing. The staging pages are shipped by hand, so the job tests whatever pages are live when it runs; ship the pages first when the branch has page changes.

### Growth Dashboard numbers (builder only)

The Growth Dashboard page (`/builder/growth-dashboard`) stores its numbers in `growth_dashboard_data`: the row `state` holds what the old app kept in the browser's localStorage under the key `goodo3m_v1`, the row `plan` holds the plan figures that the old app had written into its code. Only builders can read or write the table (`supabase/tests/growth_dashboard_wall_test.sql`). Nothing real is seeded. To move the numbers once, open goodo-growth-dashboard.vercel.app in the browser that holds them, open the developer console and run `copy(localStorage.getItem('goodo3m_v1'))`, then paste the result on the page's Import tab. Enter the plan figures on the Plan tab.

### Ad Name Generator (builder and employee)

The Ad Name Generator page (`/ad-name-generator`) is the old generator's screen with the same name format. Its codes come from `peek_ad_code` (shows the next code, spends nothing) and `claim_ad_code` (spends one, only when the name is copied) over `ad_name_counter`. Both refuse anyone who is not builder or employee, inside the function body; `scripts/staging-client-wall-functions.mjs` checks that clients are refused and staff can peek. Client and Theme / Persona lists come from `ad_accounts` and `angle_clusters` with the staff session. The old generator and the Goodo OS naming page keep running until step 9 of the release.

### Goodo OS client model (step 3)

One client list: the dashboard `clients` table, keyed by `slug`. `client_ad_accounts` links a client to zero or more ad accounts, `client_members` links a client login to a client that has no ad account, `engagements` holds one row per 45-day cycle (clients read their own client's rows through `get_user_client_slugs()`), and `engagement_notes`, `source_mappings` and `goodo_os_workspace_users` are staff only (the last builder only). Goodo OS roles map owner to builder, staff to employee, client to client; `apply_goodo_os_user_role_mapping()` (service role) adds a role only to a login with no role. Design and rejected alternatives: `docs/goodo-os-foundations.md`. Tests: `supabase/tests/goodo_os_foundations_test.sql`, plus lines in both staging wall scripts. Nothing real is seeded.

The Content Pipeline board (`pipeline_tasks`) is keyed by client: `client_slug` is required and `account_id` is written only when the client has exactly one linked ad account. `sync-clickup-tasks` resolves a ClickUp folder through a `source_mappings` row (`provider = 'clickup'`, `kind = 'folder'`) first, then by name against clients and their ad accounts. A client reads rows of its linked ad accounts or of its own clients. `clickup_client_folders` is gone (migration 20261109000007). Tests: `supabase/tests/clickup_client_model_test.sql` and lines in `scripts/staging-client-wall-check.mjs`. On `/pipeline` a client login sends no account filter and gets every row its rules allow, so a client with no ad account (`client_members` only) or with several ad accounts sees its board. Staff, and a builder previewing as a client, still pick an ad account. Test: `src/test/pipelineBoardByClient.test.tsx`.

### Client view by cycle (phase 5)

The client board groups work by cycle: the month named in the task ("November Asset 3"). `sync-clickup-tasks` stores it as `pipeline_tasks.cycle_month` (first day of the month, with the year taken from the task's due date, delivery day or creation date) and the delivery day as `delivered_at` (ClickUp closed date, else done date, else last update). A cycle header shows "N of M delivered", a progress bar and, only when exactly one engagement of the client started in that month, that engagement's dates (engagements are readable by the owning client). Delivered work newer than 30 days stays in `pipeline_tasks`; older delivered work, up to a year back, is kept in `pipeline_delivered` (migration 20261113000001: client-safe fields only, staff and the owning client read, nobody writes from the browser, written by the sync) so past cycles keep their finished tasks. It is a separate table because the staff Home page reads every `pipeline_tasks` row in one request and a year of finished work there would pass the 1000 row limit of that request. A client with no ad account but a `client_members` link lands on `/pipeline`. Tests: `supabase/tests/pipeline_delivered_test.sql`, `src/test/pipelineCycles.test.ts`, `src/test/pipelineCyclesView.test.tsx`, `src/test/waitingOnYouLine.test.tsx`, the Deno tests of the sync, and a "Client view by cycle" block in `scripts/staging-client-wall-check.mjs` (page queries as client A and B, own cycles only, field level, no writes). `node scripts/seed-staging-dashboard.mjs` seeds this month's board plus two earlier cycles for `demo-glowdrip` and delivered work for `demo-northwind` (which client A must not see).

### Job queue and reminders (step 3)

`durable_jobs`, `job_audit`, `slack_destinations` and `reminders` (migration 20261109000005) are staff only. Jobs are written only through the service-role queue functions; staff can replay or close a job in recovery. Only a builder can add or confirm a Slack destination. The worker that sends is `run-slack-jobs` (cron every 5 minutes, removed on staging by the lockdown). It refuses with 409 outside the production project, does nothing while the `outbound_switches` row `slack_sends` is missing or off (no row exists), and answers 503 without `SLACK_BOT_TOKEN`. Staging has neither a switch row nor a token. Tests: `supabase/functions/run-slack-jobs/index.test.ts`, `supabase/tests/slack_sends_test.sql`. Tests: `supabase/tests/durable_jobs_test.sql`, plus lines in both staging wall scripts.

### Roles from the old dashboard

There are two kinds of people (owner decision 2, 2026-11-11): anyone who works at Goodo Studios is an employee, and anyone who is a client is the viewer, which Verdanote calls `client`. No new role value exists. The dashboard role `admin` becomes `builder`, `producer` (and any other staff role, such as editor) becomes `employee`, and `viewer` becomes `client`. `user-management` accepts `dashboard_role` in place of `role` when creating or updating a user; since step 5d it reads the mapping from `staff_role_mappings` (`mapDashboardRoleWith` in `supabase/functions/_shared/dashboard-role-map.ts`) (a role the table does not list is an employee). Staff are managed on the Team and settings page (`/team`); Settings > Admin keeps every login, including client logins and their accounts. A dashboard `viewer` creates a client login (it still needs its ad accounts or a client link; a client login is linked to its client on the client's Setup tab). Goodo OS roles map the same way: owner to builder, staff to employee, client to client.

### One staff list (step 5d)

The mapping is data since migration 20261111040001: `staff_role_mappings` held admin -> builder, producer -> employee and viewer -> employee (flagged). Migration 20261116070001 settles it: viewer -> client, the flag (`needs_owner_decision`, `staff_invites.mapping_flagged`) is gone, and `dashboard_role_to_verdanote_role` gives employee for any staff role the table does not list. A viewer whose login is a client login with no client linked shows "No client linked yet" with a link to the clients, where the client's Setup tab links it (issue `no_client_linked`). A viewer is not invited from the staff list (a client login is made on the Setup tab), and `set_staff_role` also sets `client`, for a login that has no role yet. `staff_reconciliation()` (builder only) lists every team list member (`app_users`) and every staff login, matched by exact email with case and spaces ignored, with the mismatches: `no_login`, `client_login`, `no_staff_role`, `role_differs`, `no_client_linked`, `inactive_with_staff_role`, `not_on_team_list`, `possible_name_match`. Nobody is merged by name. Invites are prepared in `staff_invites` and never sent from Verdanote. Counts only, no personal data: `node scripts/staff-reconciliation-report.mjs` (same secrets as the wall check). Tests: `supabase/tests/staff_team_reconciliation_test.sql`, lines in both staging wall scripts.

## Releasing staging to production

The first release happened on 2026-11-14. This section records what was done, what remains, and the exact order for the next release. Production is project `gwyxaqoaldnaavkjqquv`, site www.verdanote.com. The database part of a release is one-way, so get Matthew's sign-off first and do not start while an owner decision in "Owner decisions still open" blocks a step you are about to run.

### Release record, 2026-11-14

Done on that day:

- **Functions.** `staging` was merged into `main`; CI ran `deploy-functions` and shipped every server function to production.
- **Migrations.** 70 migrations were applied by hand with `supabase db push --linked --include-all --yes`, from a linked clean worktree of `main`.
- **Site.** `vercel deploy --prod` from a clean worktree of `main`.

Not recorded anywhere, so confirm before relying on them: the step 1 backup (check the restore point in the Supabase dashboard), the step 2 rehearsal, and the step 5 and step 12 checks after the release.

Lessons from that day:

1. **`--include-all` is required.** Some pending migration files have a timestamp earlier than production's last applied migration. A plain `supabase db push` refuses those; `--include-all` applies them. Read the pending list first with `supabase migration list --linked`, and run `supabase db push --linked --include-all --dry-run` before the real push.
2. **A release pull request runs the production E2E job.** That job needs the new backend (functions and migrations) to be live, so it cannot pass before steps 3 and 4 are done. Do not wait for it to go green first: ship the backend, then re-run the job.
3. **Link a worktree, not the main checkout.** Make a clean worktree of `main` (`bash .claude/skills/worktree/worktree.sh --name release-main --source repos/private/verdanoteanalytics --base origin/main`) and link it: `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN,SUPABASE_DB_PASSWORD -- supabase link --project-ref gwyxaqoaldnaavkjqquv --workdir <worktree path>`. The vault also holds `VERDANOTE_DB_PASSWORD`; the vault policy is to namespace passwords per project, so if the link or push answers a password error (28P01), try the other name.
4. **Three production E2E tests fail until ClickUp is connected** (step 6, `CLICKUP_API_TOKEN`). Name them in the release pull request so a red run is not mistaken for a new regression, and re-check them after the token is set.

### Status of steps 0 to 16 (as of 2026-11-14)

| Step | What | Status | Command or what blocks it |
|---|---|---|---|
| 0 | Client-data fix | Done | Migration `20261111060001` and the `accounts` function went out with the release. Check: `supabase migration list --linked` shows it applied. |
| 1 | Backup | Not recorded | Confirm the restore point in the Supabase dashboard (Database, Backups). |
| 2 | Rehearse | Not recorded | Moot for this release. Do it before the next one. |
| 3 | Merge, functions ship | Done | 2026-11-14. |
| 4 | Migrations | Done | 70 applied with `--include-all`. |
| 5 | Confirm the functions | Ready to run | `bash scripts/smoke-test.sh` against production, and compare the deployed functions in the Supabase dashboard with the folders in `supabase/functions`. |
| 6 | Secrets | Done except two deferred | Set on production 2026-11-14: `SITE_URL`, `META_ACCESS_TOKEN`, `CLICKUP_API_TOKEN`, `CLICKUP_WEBHOOK_SECRET` (with the production ClickUp webhook), `FIREFLIES_API_KEY`, `SLACK_BOT_TOKEN`, both storage vault secrets, and `ANTHROPIC_API_KEY` was already there. Deferred by Matthew, to be supplied later and blocking nothing: `RESEND_API_KEY` (the weekly digest is not emailed) and `SLACK_WEBHOOK_URL` (failing health checks and report alerts post nothing). `CLICKUP_WRITEBACK_*` and `CLIENT_INVITES_SEND_ENABLED` stay off by design. Status: `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/prod-secrets-status.mjs`. |
| 7 | Copy the old dashboard data | Blocked by an owner decision | Decision 10 (real client data) and the owner's confirmation of the read of the old dashboard database. Then: dry run, then the copy (see step 7 below). |
| 8 | Copy the storage files | Blocked by step 7 | Same decision. Then the two commands in step 8 below. The vault secrets `storage_signing_project_url` and `storage_signing_service_role_key` must be set on production first (step 6 script checks them). |
| 9 | Ad code counter | Blocked by step 7 | Run in one sitting with the old generators switched off: `node scripts/ad-code-counter.mjs` prints the checklist (see step 9 below). |
| 10 | Re-point the HQ processes | Blocked by step 7 and a human step | A builder creates the production ingest token on Integration health and stores it in the vault as `VERDANOTE_INGEST_TOKEN` (not done). Then the checklist in step 10. |
| 11 | Ship the pages | Done | 2026-11-14, `vercel deploy --prod` from a clean worktree. |
| 11b | Old public links | Blocked by owner decision 4 and the final copy | Decision 4 (keep links on the old address or forward them) and step 7 as the final copy. Then the checklist in step 11b. |
| 12 | Check production | Ready to run, by hand | The wall check script refuses production, so the check is manual (step 12 below). A production version of the script does not exist. |
| 13 | Cron jobs | Ready to run | Read only SQL in step 13. |
| 14 | Coda removal | Done | Functions, tables, cron jobs and secrets are gone on production and staging (step 14). |
| 15 | Staff list | Blocked by an owner decision | Decision 3 (who is builder or employee). Decision 2 is settled. Run `staff_reconciliation()` when it is made. |
| 16 | Redirects from the old dashboard | Blocked by step 12 and owner decisions 4 and 9 | Only after step 12 passes. |

Every `hq secrets exec` command here runs from the repository root. The two copy scripts and the counter script read the old dashboard, which needs Matthew's confirmation first (the `--confirm-source` flag); nothing here has read it yet.

### Runbook for the next release

Do these in order. Functions, then migrations, then the site.

1. **Before you start.** The last push to `staging` has a successful `deploy-staging` and `e2e-staging` (`gh run view <id> -R Goodo-Studios/verdanoteanalytics --json conclusion -q .conclusion` must print `success`, read it unpiped). Matthew has said go. No owner decision blocks a step you will run. Take a backup and note its time (step 1).
2. **Open the release pull request** from `staging` into `main`: `gh pr create -R Goodo-Studios/verdanoteanalytics --base main --head staging --title "Release staging to production"`. Its production E2E job stays red until the backend is live (lesson 2). Write the three known failing tests in the description until ClickUp is connected.
3. **Functions.** Merge the pull request. CI runs `deploy-functions` against production. Wait for it and read `gh run list -R Goodo-Studios/verdanoteanalytics --branch main --limit 3 --json databaseId,workflowName,conclusion`; the deploy run must be `success`.
4. **Migrations, straight after step 3.** Functions that write columns added by a pending migration fail until it is applied (for example `clickup-os-sync` and migration `20261207080002`), so do not leave production between steps 3 and 4. From a linked clean worktree of `main` (lesson 3):
   - `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN,SUPABASE_DB_PASSWORD -- supabase migration list --linked --workdir <worktree path>`
   - `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN,SUPABASE_DB_PASSWORD -- supabase db push --linked --include-all --dry-run --workdir <worktree path>`
   - the same command without `--dry-run` and with `--yes`.
5. **Site, last.** From a clean worktree of `main`, linked to the `verdanoteanalytics` Vercel project: `vercel deploy --prod --yes`. Pages only change when you do this; CI does not ship them.
6. **Re-run the production E2E job** on the pull request or the merge commit now that the backend is live, and read its conclusion the same way as in step 1.
7. **Verify** (all read only):
   - Migrations: `supabase migration list --linked --workdir <worktree path>` shows no migration as local only.
   - Functions: the deployed functions in the Supabase dashboard match the folders in `supabase/functions`. `bash scripts/smoke-test.sh` passes.
   - Secrets: `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/prod-secrets-status.mjs`.
   - Site: the served script changed. `curl -s https://www.verdanote.com/ | grep -o '/assets/index-[A-Za-z0-9_-]*\.js'` before and after step 5 prints a different file name.
   - Cron: the SQL in step 13.
   - Ad codes (after step 9): `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/ad-code-counter.mjs --verify`.
   - Client and staff checks by hand: step 12.
8. **Write it down.** Update the "Release record" above with what ran, the migration count and anything that went differently.

Each step has a rollback note. A database change does not roll back cleanly, so the rollback for most database steps is "fix forward with a new migration, or restore the step 1 backup". The pages roll back in Vercel within minutes.

### Step 0. Client-data fix (done)

Migration `20261111060001_ad_accounts_client_column_wall.sql` closed a client-data hole: a client login could run `select * from ad_accounts` with its own token and read every column of its linked accounts (AI prompts, kill and scale thresholds, attribution notes, targets and the TikTok access token). It went out with the 2026-11-14 release together with the `accounts` function change that reads through the `user_accounts` link and returns only allow-listed columns. Both are in production after that release; the earlier plan to ship it alone first was not needed.

Rollback: re-create the dropped policy `"Client can view linked accounts"` on `public.ad_accounts` (its definition is in the git history of the migration that created it), then redeploy the previous `accounts` function. Do this only if client pages break; the hole it re-opens is the reason for the fix.

### Step 1. Backup

Take a fresh backup of the production database and note its time. Confirm a restore point exists in the Supabase dashboard (Database, Backups).

Rollback: this is the rollback for every database step below.

### Step 2. Rehearse

Copy production into a scratch Supabase project, apply every pending migration to it in filename order with `--include-all`, and confirm none fails. Run the pgTAP suite against it (`supabase test db`). The row copy has no scratch target; run its dry run against production instead (step 7).

Rollback: delete the scratch project. Nothing touches production.

### Step 3. Merge staging into main (functions ship)

Merge `staging` into `main`. CI runs `deploy-functions`, which ships every server function to production and smoke-tests them. CI does not apply database changes and does not delete functions. Confirm with `gh run view <id> -R Goodo-Studios/verdanoteanalytics --json conclusion -q .conclusion` that the run on the merge commit is `success`.

Rollback: revert the merge on `main`; CI redeploys the previous versions of the functions that existed before. A function that is new in this release stays deployed after a revert: delete it by hand (`supabase functions delete <name> --project-ref gwyxaqoaldnaavkjqquv`).

### Step 4. Apply the migrations in order

From a linked clean worktree of `main`: `supabase db push --linked --include-all --yes`, after `supabase migration list --linked` and a `--dry-run` (see the runbook). `--include-all` is needed because some pending files are older than production's last applied migration (lesson 1). The `ciWorkflow` test keeps CI from pushing migrations to production, so this step is always by hand.

Migrations that needed a check on the way last time:

- `20261111040001_staff_team_reconciliation.sql`: the role mapping as data.
- `20261116070001_roles_employee_and_client.sql`: viewer maps to client, staff roles to employee, the owner flag is dropped, reconciliation reports `no_client_linked`. It drops and recreates `staff_reconciliation()` and `set_staff_role_mapping()` (new argument lists).
- `20261112000003_scheduled_checks.sql`: creates the two production-only cron jobs (step 13).
- `20261113000001_pipeline_cycles.sql`: `pipeline_tasks.cycle_month` and `delivered_at`, and the `pipeline_delivered` table. The board stays as it was until the ClickUp sync runs.
- `20261110000001`: removes `coda_tasks` and the `sync-coda-names-daily` cron job (step 14).

Rollback: no clean rollback. Fix forward with a new migration. If data was damaged, restore the step 1 backup (this also loses writes made since).

### Step 5. Confirm the functions

Compare the deployed functions in the Supabase dashboard with the folders in `supabase/functions` (CI never deletes a function, so a removed folder leaves its function deployed until someone deletes it). Then run `bash scripts/smoke-test.sh` against production (it defaults to the production URL; CI also does this at step 3). Functions that need a secret answer 503 until step 6 sets it; that is expected.

Rollback: as step 3.

### Step 6. Set the secrets

Deferred, 2026-11-14: Matthew will supply `RESEND_API_KEY` and `SLACK_WEBHOOK_URL` later (no value is in the vault under any name). No other step waits on them. When they arrive, set them with the command below and redeploy `send-digest` (Resend) and `system-health-check`, `reports`, `scheduled-reports`, `sync`, `refresh-media-queue` (Slack webhook).

Set each from the vault, never typed into a chat or a file. Names only here. After each `supabase secrets set`, force a redeploy of the functions that read it (`supabase functions deploy <name> --project-ref gwyxaqoaldnaavkjqquv`): running containers do not pick up a new secret on their own.

`hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/prod-secrets-status.mjs` lists which of the secrets below are set on production (names only, never values), for each missing one what stays off, and a `supabase secrets set` command for it. It also reads the two vault names from the database. Add `--strict` to make it exit 1 when something is missing. `--target staging` runs it against staging with the staging token.

| Secret | Read by | What breaks quietly without it |
|---|---|---|
| `CLICKUP_API_TOKEN` | `sync-clickup-tasks`, `push-brief-to-clickup`, `clickup-folders`, `clickup-os-sync`, `clickup-webhook` | The sync answers 503 `clickup.no_token` and Integration health shows it, but a client keeps the last good board with an "Updated ... ago" line, so a client sees a board that is going stale without being told. The ClickUp folder picker and the Push to ClickUp buttons fail (a pasted folder id still works). The task copy into `os_tasks` does not run. |
| `CLICKUP_WEBHOOK_SECRET` | `clickup-webhook` | The webhook answers 401 to every ClickUp event. Create it with `scripts/register-clickup-webhook.mjs` (see the OS-007 section). |
| `SITE_URL` | every function (CORS) | Browser calls are answered with `*` instead of only `https://www.verdanote.com`. |
| `FIREFLIES_API_KEY` | `fireflies-transcript`, `meeting-recaps` | Meeting recaps cannot pull transcripts (503). No recap appears and nothing else says why. |
| `ANTHROPIC_API_KEY` (set on production) | `client-insights`, `meeting-recaps`, `reports`, `vault-analyze`, `agent-evaluations` | `client-insights` answers an empty list with `reason: "ai_key_missing"`, so the client page shows no insights and no error. The other functions fail their AI step. |
| `SLACK_BOT_TOKEN` | `run-slack-jobs`, `integration-health` | `run-slack-jobs` answers 503 and the queue grows; no Slack message goes out. Sending also needs the `slack_sends` switch on and a confirmed channel. |
| `SLACK_WEBHOOK_URL` | `system-health-check`, `reports`, `scheduled-reports`, `sync`, `refresh-media-queue` | Without it a failing health check and report alerts post nothing. |
| `RESEND_API_KEY` | `send-digest` | The weekly digest is generated, returned as HTML, marked as sent, and never emailed. |
| `CLICKUP_WRITEBACK_ENABLED`, `CLICKUP_WRITEBACK_LIST_IDS` | `clickup-writeback` | Off by design. Leave unset until Matthew picks a test list (OS-017 section). |
| `CLIENT_INVITES_SEND_ENABLED` | `client-invite` | Off by design. Client invites stay a dry run that sends nothing until Matthew approves sending. |
| `META_ACCESS_TOKEN` | the ad sync and backfill functions | The ad sync cannot read Meta. |
| Auth email setup (Supabase Auth, no new secret) | `invite-user` | Invites fail with "The invite email could not be sent" and leave no login. Also needed for password reset mail. Set the project's email sending (SMTP or the built-in provider) and send one test invite to yourself. |
| Storage signing, as database vault secrets `storage_signing_project_url` and `storage_signing_service_role_key` | `approve_application`, `approve_actor_application`, `delete location` photo removal | Approving an application that has files fails with the storage error and changes nothing; deleting a location leaves its photos in storage. Set them in the production SQL editor with `select vault.create_secret(<value>, '<name>');`, values taken from the vault, never pasted into chat. |

Set one function secret from the vault with `hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN,<NAME> -- sh -c 'supabase secrets set <NAME>="$<NAME>" --project-ref gwyxaqoaldnaavkjqquv'`. The vault entry name can differ from the secret name; list names with `hq secrets list --company goodo-studios`. Do not use `VERDANOTE_STAGING_SUPABASE_ACCESS_TOKEN` for production: it has no access there.

Rollback: `supabase secrets unset <name> --project-ref gwyxaqoaldnaavkjqquv` and redeploy the functions that read it. The functions fall back to the missing-key behavior in the table.

### Step 7. Copy the old dashboard data

Reads of the old dashboard database (`qlvdvpchriyrsjtewwxx`) and writes to production both use the vault secret `SUPABASE_ACCESS_TOKEN`. Run the dry run first. It reads row counts and checksums from the old dashboard and from production (production through the read-only endpoint, so it cannot change anything), prints the row counts per table, writes the report, and leaves a receipt file:

```bash
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/dashboard-copy.mjs --target production --confirm-production gwyxaqoaldnaavkjqquv --confirm-source qlvdvpchriyrsjtewwxx --report dashboard-copy-production-dry-run.md
```

Read the report. Then the copy, within 120 minutes of the dry run:

```bash
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/dashboard-copy.mjs --target production --confirm-production gwyxaqoaldnaavkjqquv --confirm-source qlvdvpchriyrsjtewwxx --write --real-client-data-approved --report dashboard-copy-production-report.md
```

The copy is refused unless a dry-run receipt for the same source, target and table list exists and is fresh, and it uses the receipt up, so every real run needs its own dry run. Rows are inserted with `on conflict do nothing`, so a second run adds nothing twice and production rows that already exist are never overwritten. After the copy the script compares row counts and a checksum of every row per table and exits 1 on a mismatch; a table can differ legitimately when production held rows of its own (for example clients made by hand), so read those lines. The ad code counter is not touched here; step 9 does it. Details and every safety rule: `docs/dashboard-copy.md`.

Needs decision 10 and the owner's read confirmation of the old dashboard database first. Run it again as the final copy after the HQ writers are paused (step 10).

Rollback: the load is safe to repeat. To undo, empty the copied tables (only those the script created; never `clients`, which other tables point at) or restore the step 1 backup. The script has no `--replace` on production.

### Step 8. Copy the storage files

Run after the row copy, headshots and photos first, then videos, then the four application buckets. The script reads the old dashboard as a viewer login (`DASHBOARD_VIEWER_EMAIL`, `DASHBOARD_VIEWER_PASSWORD`, `DASHBOARD_ANON_KEY` in the vault) and writes with the production service role key, which it fetches with `SUPABASE_ACCESS_TOKEN` for the run and never prints.

```bash
hq secrets exec --company goodo-studios --only DASHBOARD_VIEWER_EMAIL,DASHBOARD_VIEWER_PASSWORD,DASHBOARD_ANON_KEY,SUPABASE_ACCESS_TOKEN -- node scripts/dashboard-storage-copy.mjs --target production --confirm-production gwyxaqoaldnaavkjqquv --confirm-source qlvdvpchriyrsjtewwxx --dry-run
hq secrets exec --company goodo-studios --only DASHBOARD_VIEWER_EMAIL,DASHBOARD_VIEWER_PASSWORD,DASHBOARD_ANON_KEY,SUPABASE_ACCESS_TOKEN -- node scripts/dashboard-storage-copy.mjs --target production --confirm-production gwyxaqoaldnaavkjqquv --confirm-source qlvdvpchriyrsjtewwxx
hq secrets exec --company goodo-studios --only DASHBOARD_VIEWER_EMAIL,DASHBOARD_VIEWER_PASSWORD,DASHBOARD_ANON_KEY,SUPABASE_ACCESS_TOKEN -- node scripts/dashboard-storage-copy.mjs --target production --confirm-production gwyxaqoaldnaavkjqquv --confirm-source qlvdvpchriyrsjtewwxx --verify
```

The dry run lists files and bytes per bucket and leaves a receipt; the real run needs that receipt (same source and target, under 120 minutes old) and uses it up when no file failed. Files already in production with the same size are skipped, so a second run is safe. `--verify` compares every path and size and exits 1 on a difference. Add `--bucket <name>` to work one bucket at a time. Open 10 creators and 10 actors with media on the site. Anything submitted through the public forms after the copy needs another run. Plan and credential choice: `docs/dashboard-storage-copy-plan.md`. The two storage vault secrets from step 6 must be set first.

Rollback: delete the copied objects. The old project is only read.

### Step 9. Ad code counter, in one step with no gap

Raise production `ad_name_counter` to the old dashboard's latest value (raise only, never lower) and, at the same moment, switch off the old Ad Name Generator (goodo-ad-name-generator) and the Goodo OS ad naming page. If either keeps issuing codes after the raise, two ads can get the same code.

```bash
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/ad-code-counter.mjs
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/ad-code-counter.mjs --confirm-source qlvdvpchriyrsjtewwxx
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/ad-code-counter.mjs --confirm-source qlvdvpchriyrsjtewwxx --apply --confirm-production gwyxaqoaldnaavkjqquv
hq secrets exec --company goodo-studios --only SUPABASE_ACCESS_TOKEN -- node scripts/ad-code-counter.mjs --confirm-source qlvdvpchriyrsjtewwxx --verify
```

The first prints the switch-off checklist and reads nothing. The second reads both counters, shows what a run would do, and checks `peek_ad_code`. The third switches nothing off by itself: do the checklist first (old generators off), then run it. It reads the old counter again right before the write and uses `greatest`, so it cannot lower the counter. The fourth confirms the Verdanote counter is at or above the old one and that `peek_ad_code` shows the counter plus one, and reports it if the old side has moved ahead because a generator is still on. `peek_ad_code` itself refuses non-staff, so the script borrows the first builder's id for one read-only select. The script also takes `--target staging` (with the staging token) for a rehearsal.

Rollback: switch the old generator back on only after setting its counter above Verdanote's current value; never let two generators issue codes at once.

### Step 10. Re-point the HQ processes that write client progress

Five HQ processes wrote client progress into the old dashboard database: `scripts/seed-clients.ts` (one shot), and the worker skills `head-of-strategy/run-cycle` (monthly), `editor/deliver` (per delivery), `creative-strategist/sync-performance` (weekly) and `goo-attio-logger/update-client-knowledge` (per check-in). They now all call one script, `companies/goodo-studios/scripts/sync/push-client-progress.py`, which posts to the `ingest-client-progress` function. The target is staging unless `VERDANOTE_INGEST_TARGET=production` is set (or `--target production` is passed); the token comes from the vault (`STAGING_VERDANOTE_INGEST_TOKEN` for staging, `VERDANOTE_INGEST_TOKEN` for production). The old dashboard write is off unless `DASHBOARD_LEGACY_WRITE=1`.

Checklist (do in order, with the HQ processes paused):

1. Production token. Sign in to production as a builder, open Integration health, "Client progress feed", create a token named for the job (for example `hq-processes`). Copy it from the one-time panel and store it straight away: `pbpaste | hq secrets set VERDANOTE_INGEST_TOKEN --company goodo-studios --from-stdin` (the token is still on the clipboard from the Copy button; never paste it into chat or a file). It cannot be shown again; if it is lost, revoke it and make another.
2. Final copy of the old dashboard data (step 7), so `clients` and `deliverables` hold the latest history before the feed starts.
3. Dry run against production: `hq secrets exec --company goodo-studios --only VERDANOTE_INGEST_TOKEN -- python3 companies/goodo-studios/scripts/sync/push-client-progress.py --target production --seed --dry-run` (prints counts only).
4. Backfill: the same command without `--dry-run`. It sends every active client in one batch (up to 100) and prints how many were applied and refused. A refused client is unknown to Verdanote (no client with that slug); fix the roster, do not force it. Hand-made clients are applied.
5. Switch the target: set `VERDANOTE_INGEST_TARGET=production` where the processes run (the shell environment of the HQ sessions and the crons), and make sure `DASHBOARD_LEGACY_WRITE` is not set.
6. Resume the processes. Confirm one write from each lands: Integration health, "Latest calls", shows the process name, and the client's "Last updated" line changes. Nothing should reach the old database.
7. Revoke any test token left on the page.

What Verdanote derives instead of ingesting: the delivery numbers (delivered N of M, last delivery day) come from the ClickUp tasks that `sync-clickup-tasks` stores, for any month that has tasks. HQ still sends `pct_complete`, status, contract dates, strategist and the `cycle_brief`, `report` and `performance` deliverables, and `delivery` for months with no ClickUp task.

Decision made 2026-11-11: hand-made clients (`origin = 'manual'`) are accepted by the feed. The feed never changes `origin`, so a hand-made client stays editable on the client page and a value entered by hand can be replaced by the next feed update that names it. The stored value `clients.origin = 'coda'` is an old name, kept on purpose for the clients these processes sync (owner decision 2026-11-15: 12 production and 14 staging clients keep it); those clients stay read only on the client page because of it. Likewise the table `name_mappings` (668 production rows) keeps its curated ad-name to tag mappings; the tag resolver reads it before the ad-name parser.

Rollback: set `DASHBOARD_LEGACY_WRITE=1` and `VERDANOTE_INGEST_TARGET=staging` to point the processes back at the old database, and revoke the production token. Rows written to Verdanote in between are copied back by hand, so keep a note of when each process was switched.

### Step 11. Ship the pages (done 2026-11-14)

From a clean worktree of `main` linked to the `verdanoteanalytics` Vercel project: `vercel deploy --prod --yes`. Then verify the live bundle changed (the served script file name differs from before, see the runbook). Do not report the pages live off the merge alone: CI ships functions, not pages. The repository has a tracked `.env` that `vercel deploy` uploads from the folder it runs in; a clean worktree keeps unrelated local files out of the upload.

Rollback: promote the previous deployment in Vercel (instant rollback).

### Step 11b. Old public links (approval boards, casting, location boards, call sheets, application forms)

Links already sent out point at `goodostudios-production.vercel.app`. Verdanote now serves the same pages at the same paths, so they can be forwarded one to one. The Verdanote pages read and write Verdanote's database, so the old host must stop serving them the day the copy is final.

1. **Token copy.** `scripts/dashboard-copy.mjs` copies `approval_boards`, `location_boards` and `call_sheets` with their `token` values unchanged. A database trigger on each table (enabled even while the copy runs with triggers off) writes a hash row into `public_link_registry`, which is all the public pages look up. After the final copy, run `select public.public_link_backfill_registry();` in the production SQL editor: all three counts (approval_board, location_board, call_sheet) must be 0. A non-zero count means a link was copied without its hash row (the function adds it). Then open one old token of each type on the Verdanote host (the page shows the board, not "not available").
2. **Forward the old host.** On the old dashboard project, after the final copy and not before, add permanent redirects (HTTP 308, path and token kept) in its `vercel.json`: `/approve/:token`, `/cast/:token`, `/locations-board/:token` and `/call-sheet/:token` to `https://www.verdanote.com/<same path>`; `/creatorapply`, `/actorapply` and `/apply` (which the old host sent to `/creatorapply`) to the same paths on `https://www.verdanote.com` (`/apply` goes to `/creatorapply`). The redirect carries only the path, so the secret token reaches Verdanote and nobody else. Keep the redirects for good: the links are in clients' inboxes.
3. **Order matters.** Revokes and votes made on the old host after the final copy are lost. Pause the old public pages (or forward them) as soon as the final copy finishes, then verify step 1.
4. **Revoked links** copy as they are and answer "turned off" on Verdanote. Links never expire (US-005, migration `20261221061041`): approval, casting, location board and call sheet links keep working until staff revoke them, including call sheets for past shoots, and staff cannot set an expiry.
5. **Application forms.** They have no token, so nothing is copied for them. Applications already submitted on the old host are copied with the other tables. Forms left open in a browser at the moment of the release lose their draft (it is two hours long) and show "open a long time, please reload". Sent form links need no data step, only the redirect. Uploaded files go to the application buckets in Verdanote, in the same `applications/<id>/` layout the old host used, so Approve works on them.
6. **Check after the release:** `scripts/staging-public-link-wall-check.mjs` has a staging-only guard, so on production open a revoked link, a wrong token and a live link by hand and confirm 410, 404 and the board.

Rollback: remove the redirects on the old host. Links made on Verdanote after the release then stop working for people who opened the old address, so only do this early.

### Step 12. Check production

The client wall check scripts (`scripts/staging-client-wall-check.mjs` and the others in "The full client wall") read `STAGING_*` secrets and refuse the production project, and `e2e-staging/` refuses production, so none of them can run here. The database parts of the wall (parts 1, 2, 2b and 6) already run in CI on every change. Check production by hand with a production client test login and a staff login:

- As staff: every menu item and tab opens, the client switcher keeps its choice, Ctrl+K finds a page.
- As a client: exactly the five client items, no switcher or search, every staff route lands on the client home, the pipeline page shows its cycles or the empty state.
- As a client, open the Creative and Overview pages (the account list still loads, which step 0's fix depends on).
- `bash scripts/smoke-test.sh` passes.
- Run `staff_reconciliation()` (step 15).

A production version of the wall check would need production test logins that do not exist yet; it is not built.

Rollback: if a wall check fails, roll the pages back first, then investigate. A wall failure is a stop.

### Step 13. Cron jobs (production only)

Two scheduled jobs exist only in production because they need `pg_cron`, `pg_net` and the vault service role key. Migration `20261112000003` creates them: `check-operating-budgets-daily` (13:15 UTC daily) and `check-integration-alerts-30m` (every 30 minutes). Confirm with `select jobname, schedule, active from cron.job order by jobname;` in the production SQL editor and that the first run shows in the "last run" line on Operating costs and Integration health (`check_runs`). `run-slack-jobs` (every 5 minutes) is also created by an earlier migration and does nothing until the `slack_sends` switch is on, and `clickup-os-sync-nightly` (07:30 UTC) and `clickup-writeback-every-minute` come from the OS migrations. The staging lockdown script never runs against production.

Rollback: `select cron.unschedule('<jobname>');`.

### Step 14. Coda removal (done)

Done 2026-11-14 and 2026-11-15: Coda is gone from Verdanote production and staging. The three Coda functions (`create-coda-brief`, `sync-coda-names`, `sync-coda-tasks`) were deleted from production, `coda_tasks` and the Coda cron jobs were removed by migration `20261110000001`, and no Coda secret exists in the Supabase function secrets, the Supabase vault, the HQ vault, GitHub Actions or Vercel (`CODA_API_KEY` was never set on production or staging). The one-off tool that did this, `scripts/coda-cleanup.mjs`, was removed once it had nothing left to do. Do not write to Coda for any reason.

Run record 2026-11-14 for steps 6, 7 and 11b on production: step 7 copied the old dashboard tables (30 of 32 tables match exactly; `app_users` holds production's own rows too and `clients` differs in checksum only); step 6 set `SITE_URL`, `META_ACCESS_TOKEN`, `CLICKUP_API_TOKEN`, `FIREFLIES_API_KEY`, `SLACK_BOT_TOKEN` and both storage vault secrets (functions that read a new secret still need a redeploy); `CLICKUP_WEBHOOK_SECRET`, `RESEND_API_KEY` and `SLACK_WEBHOOK_URL` have no value in the vault; step 11b's `public_link_backfill_registry()` reported 0 missing and the registry holds all 57 links.

Two production secrets, `LINKEDIN_JSESSIONID` and `LINKEDIN_LI_AT`, are not read by any function code. They are not Coda; find out what uses them before anyone unsets them.

### Step 15. Staff list

Run `staff_reconciliation()` on production (builder only; in the app, or in the SQL editor as a builder) and settle every row with the owner. Prepared invites in `staff_invites` are a list, not sent mail: send them by hand only after the owner has decided the staff list (decision 3). The role mapping (decision 2) is settled. Staff who are not on the dashboard team list see every owner's follow-ups until they are added on `/team`.

Rollback: invites can be revoked on `/team` (removes a login that never accepted).

### Step 16. Redirects from the old dashboard

Turn the redirects on only after step 12 passes. The old apps stay up, read-only, for a while in case anything was missed. Public links (approval boards, casting, location boards, call sheets, application forms) stay on the old address unless decision 4 moves them with permanent redirects (step 11b); if they move, the old links must keep redirecting forever. The Goodo OS site redirects page by page once each page is checked; after the release its server on Railway and its database are retired.

Rollback: remove the redirect rule. The old pages are still there.

### Owner decisions still open

From the plan's "Decisions for you". Decisions 1 (port everything) and 2 (roles, 2026-11-11) are decided. The rest are open as of the plan's last update:

- 3. Staff list: who gets builder or employee (15 people). Needed before invites go out (step 15).
- 4. Public links stay on the old address (recommended) or move with permanent redirects. Decides whether step 11b and step 16 need work.
- 5. Growth Dashboard audience (you, or leadership).
- 6, 7, 8. Creative Vault, Content Leaderboard and Keep-in-Touch CRM: fold in, link, or drop.
- 9. Retire old pages as each new page is checked, or leave both up for a set time.
- 10. Real client data in staging: keep the real rows already there, or remove them and keep only `demo-` clients. The copy scripts now carry the owner approval flag `--real-client-data-approved`; it is passed only after this is decided, for staging and for production.
- 11. One release (the stated direction, and what happened on 2026-11-14) or batches. Settled in practice.
- Also open: the read confirmation of the old dashboard database (`--confirm-source`), whether `CODA_API_KEY` is removed (step 14), when to switch on ClickUp write-back and client invite sending (step 6), and whether `.env` should leave git (it is tracked and uploaded with every `vercel deploy`).

## Photo and video upload (phase 6b)

Staff add and delete creator, actor and location media in Verdanote: the creator and actor pages (headshot, videos, photos, filming locations) and the location editor (photos, with "Set as main photo"). The browser asks storage for a signed upload link with the staff member's own login, sends the file straight to it with a progress bar, then adds the row. Nothing goes through the vault secrets, so uploads and deletes work on staging today.

- Layout: new files are `<owner id>/<headshot|video|photo|location>-<uuid>.<ext>` in the same buckets and tables as the copy from the old dashboard (`approve_application` uses `<id>/headshot-<name>` and `<id>/video-<name>`), so old and new files sit side by side.
- Limits: the buckets' own. Photos JPG, PNG or WebP up to 5 MB; videos MP4 or MOV, creator videos up to 100 MB, actor videos up to 250 MB. The database caps are 10 creator videos, 8 actor videos and 8 actor photos.
- Clients: refused by the staff write policy on each bucket and by the row rules on each table. `supabase/tests/dashboard_media_upload_test.sql` proves it, and the "Media upload and delete" block of `scripts/staging-client-wall-check.mjs` repeats it on staging with a throwaway creator, actor and location and one tiny file per bucket, all deleted at the end.
- Two actions still need the vault secrets `storage_signing_project_url` and `storage_signing_service_role_key`: approving an application that has files and deleting a location that has photos (they copy and remove files through `storage_admin_request`). Without them both stop, change nothing and say so in plain words. Integration health lists the two names as set, missing or "could not check" (`storage_signing_secrets_present()`, service role only; names and true or false, never a value).

## One-time setup (already done)

- Supabase project `verdanote-staging` in the Goodo Studios org, us-east-2.
- GitHub repo secrets: `STAGING_SUPABASE_PROJECT_ID`, `STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ACCESS_TOKEN`, `STAGING_SUPABASE_DB_PASSWORD`.
- Vercel project `verdanote-staging` (pages shipped with `vercel deploy --prod`) with env vars `STAGING_SITE`, `STAGING_GATE_USER`, `STAGING_GATE_PASSWORD`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Domain `staging.verdanote.com` added to the Vercel project. DNS for verdanote.com is at GoDaddy; it needs an `A` record for `staging` pointing at Vercel (value shown in the Vercel project's Domains page).
- Vault secrets (goodo-studios): `STAGING_SUPABASE_*`, `VERDANOTE_STAGING_DB_PASSWORD`, `STAGING_TEST_PASSWORD`, `STAGING_GATE_PASSWORD`.

## Pages hidden until they have data

Agent evaluations, Learning, Recommendations and Strategy have nothing feeding them yet, so they are left out of the sidebar tabs, the Home cards and the Cmd+K palette. The list is `HIDDEN_PAGES` in `src/lib/hiddenPages.ts`; removing a key from it shows that page again, and an empty list shows all four. The addresses still open for a builder (`/knowledge/learning`, `/admin/agent-evaluations`, and the Strategy and Recommendations sub-tabs of a client's Scope tab); an employee or a client who opens one is sent away. Builders list them, with a note on what feeds each, under Admin > Early pages. Tests: `src/test/earlyPages.test.tsx`, `StaffArea.test.tsx`, `sectionPage.test.tsx`, `commandPalette.test.tsx`, `clientHub.test.tsx`.

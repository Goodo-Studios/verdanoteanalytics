# Verdanote User Guide

_Staff workflow reviewed December 12, 2026. Analytics reference originally written February 27, 2026._

Verdanote is where Goodo staff plan shoots, track creator work and check how ads perform. Meta provides ad results. The team updates production details in Verdanote, and linked tasks carry their ClickUp status.

## Track a creator after client approval

1. Open **Creators → Tracking → Production**. Select the client and **Month**. Choose **All statuses**, clear **Not green only** and select **Show every creator** if you arrived from a single creator’s page.
2. Find the creator and asset together. A creator with two assets needs two rows. Approval can start a row automatically. Check the month and filters before using **Add row**. During the transition, check the source sheet for history that has yet to move over.
3. Under **Asset Name**, click the linked title. It opens the task panel, or ClickUp directly if the task has yet to sync to Verdanote. If you see **No asset linked**, use **link** and choose the existing ClickUp task for that client. Verify the task against the brief before proceeding. If two titles look alike, confirm the task ID first.
4. Use **Not green only** to find rows with an unfinished step. Check which cell needs attention. For example, a creator can have approved footage and still be waiting for payment. Edit the relevant cell in place. Reload the same client and month to confirm it saved.
5. Check the badge beside the asset for the ClickUp stage. The row’s **Status** tracks creator progress separately. A stage change in the task panel writes to ClickUp. If the badge says **status not synced yet** or **stuck**, check the original task before changing it again.

**Check a month before switching over.** Compare the unfiltered client and month against the sheet. Account for each creator and asset pair, including any missing or repeated entries. Open one linked asset and compare its task ID and stage with ClickUp. Switch to another month, then return. The original row and task should still match. Record differences before adding rows or changing stages.

## Who sees what

Builders and employees use the staff pages. Builders also manage users and system settings. Clients see their own account’s shared work and reports. If you’re previewing the client view, exit the preview to return to staff tools.

---

## Logging In

1. Go to the Verdanote URL (ask Matthew for the link)
2. Enter your email and password
3. You'll land on your dashboard automatically based on your role

**Forgot your password?** Click "Forgot password" on the login screen. A reset link goes to your email.

**First time?** Matthew or your account manager will create your account and send you credentials.

---

## For editors reviewing ad results

Open **Creative → Creatives** and check the account and date range. Search for the ad name and confirm the preview matches the cut you delivered.

ROAS measures attributed revenue per dollar of ad spend. A 2× return means $2 in attributed revenue for each $1 spent. Compare it with the client’s goal and check spend before drawing conclusions. If two cuts ran with different offers or audiences, the results alone cannot tell you which edit worked better.

---

## For Creative Strategists — Full Dashboard

### Overview

The main overview shows headline metrics for a selected account:
- **Total Spend** — all money spent in the date range
- **ROAS** — blended return across all active creatives
- **CPA** — cost per purchase/conversion
- **Total Purchases** — conversions driven by ads

Switch accounts using the dropdown in the top-left sidebar.

**This Period's Highlights** — a written summary you can edit. Use this to frame the numbers for clients before sharing.

**What's Working** — top 3 creatives by ROAS for the selected account.

**Spend & ROAS Trend** — daily chart showing how spend and returns are moving over time.

### Creatives Page

Full table of every creative with spend data.

**Columns:**
- Ad Name, ROAS, Spend, CPA, Purchases, CTR, Hook Rate (thumb stop rate), Add to Cart

**Filters:**
- Search by name
- Filter by status: Scaling / Monitoring / Paused
- Sort by: Best ROAS, Most Spend, Newest

**Status indicators:**
- 🟢 **Scaling** — ROAS above your scale threshold (default 2x)
- 🟡 **Monitoring** — between kill and scale threshold
- 🔴 **Paused** — ROAS below kill threshold (default 1x)

Click any creative to open the detail view — see the thumbnail/video, full metrics, and notes.

### Analytics Page

Deeper cuts:

- **Scale / Kill list** — which creatives to scale up budget on, which to cut
- **Win Rate** — what % of your creatives hit the scale threshold
- **Iterations** — tracks how creative concepts evolve over time
- **Trends** — daily performance over time
- **Tag Insights** — performance broken down by creative tags (hook type, format, angle, etc.)

### Tagging Page

This is where you label creatives with structured data so you can analyze patterns.

**Tags include:**
- Hook type (question, shock, testimonial, etc.)
- Format (UGC, static image, motion graphic, etc.)
- Angle (social proof, problem/solution, founder story, etc.)
- Awareness stage (unaware through most-aware)

Tag creatives manually or upload a CSV. Once tagged, the Tag Insights tab in Analytics shows which tag combinations perform best.

### Reports Page

Create and share performance reports with clients.

- Build a report for a time range
- Add context / highlights
- Share via public link (no login required for the client)

### AI Analyst

Ask questions about your creative data in plain English.

Examples:
- "Which creatives have the best hook rate?"
- "What's our average CPA for video ads vs. static?"
- "Show me Everdries' top performers this month"

---

## Content Pipeline

Staff can open an asset from **Work** or from a linked creator row. Clients can follow their own pipeline. Use the linked ClickUp task to confirm the current handoff if views disagree.

---

## For Matthew (Builder) — Settings & Admin

### Settings → Account Settings

Per-account configuration:
- **Scale threshold** — ROAS above which a creative is flagged as "scaling" (default 2x)
- **Kill threshold** — ROAS below which a creative is flagged for pausing (default 1x)
- **Date range** — how many days of data to pull (default 14)
- **Iteration spend threshold** — minimum spend before a creative is counted

### Settings → Sync

- **Manual sync** — trigger a fresh pull from Meta right now
- **Sync history** — see past syncs, errors, how many creatives were fetched
- **Cancel sync** — stop a running sync

### Settings → AI Context

Write notes about the account that the AI Analyst uses to give better answers. Describe the brand, the offer, what's worked historically.

### User Management

In your account settings or user settings page:
- **Create users** — set email, password, role, and linked accounts
- **Delete users** — remove access
- **Roles**: builder, employee, editor, client

Client users only see their assigned account. Editor users see their assigned accounts. Employee/builder see all.

---

## Syncing — How It Works

Verdanote pulls from Meta automatically. Here's what happens:

1. **Phase 1** — Fetches all your ads (id, name, campaign, status)
2. **Phase 2** — Fetches aggregated performance metrics (ROAS, spend, CPA, etc.)
3. **Phase 3** — Cleans up zero-spend creatives
4. **Phase 4** — Fetches daily breakdowns (spend per day per creative)
5. **Phase 5** — Finalizes and updates account totals

Large accounts (10k+ creatives) sync campaign-by-campaign. A full sync on a large account can take 15–30 minutes.

**If a sync shows "completed with errors"** — some data came through but something failed partway. Check the sync history for details. Usually it resolves on the next sync.

---

## Troubleshooting

**"No creatives showing"**
- Check the account selector — make sure you have the right account selected
- Check Settings → Sync History. Has a sync completed successfully?
- If the last sync failed, try triggering a manual sync

**"ROAS seems wrong"**
- Make sure your date range covers the period you're checking
- Meta attribution can shift retroactively — numbers from last week may update as conversions are attributed
- Check if your pixel events are correctly set up in Meta (purchase vs. other events)

**"I can't see an account"**
- You may not have been assigned to that account. Ask Matthew to check your user settings

**"The sync is stuck"**
- Check Settings → Sync History. If it's been "running" for more than 30 minutes with no activity, trigger a cancel and restart
- Very large accounts (18k+ creatives) can take longer — check the "last activity" timestamp

**"Thumbnails aren't loading"**
- Thumbnails are fetched separately from ad data. They may take an extra sync cycle to appear
- Some ad formats don't have thumbnails — static image ads show the image directly

---

## Quick Reference

| Thing | Where |
|---|---|
| See top performing creatives | Overview → What's Working |
| Find a specific ad | Creatives → Search |
| Check daily trend | Overview → Spend & ROAS Trend |
| See which tags convert | Analytics → Tag Insights |
| Scale / kill recommendations | Analytics → Scale or Kill |
| Share results with a client | Reports → Create Report → Share Link |
| Add a new user | Settings → Users → Create User |
| Trigger a fresh sync | Settings → Sync → Sync Now |
| Ask a data question | AI Analyst |

---

_Questions? Slack Matthew or drop a message in #11-ai._

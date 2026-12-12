# Contractor invoices: form, review queue and history import

PRD stories US-043 and US-044. Contractor invoices move from the Google Form behind the
"Contracts register" sheet (tab "Form Responses") into Verdanote.

## What is where

- Public form: `https://www.verdanote.com/invoice`. No login. Same questions as the Google Form,
  with an invoice upload and a reimbursement receipt. Files go to the private storage bucket
  `contractor-invoices`; only staff can open them.
- Staff page: Production > Invoices (`/production/invoices`). Filters by status, client, month
  and contractor, with totals for what is shown. Opening a row shows every answer, the files, the
  status history and the staff-only SSN or legal-entity answer.
- Statuses: Submitted, Approved, Ready to pay, Paid, plus Rejected (the sheet's own status for
  paused or rejected invoices). Every change records who made it and when.
- Repeated invoice numbers: the same contractor using the same invoice number on two or more
  invoices is flagged on each of those rows ("Repeated invoice number"). Nothing is rejected
  automatically, because some repeats are on purpose.
- Call sheet link (US-013): use `invoiceFormLink()` from
  `src/features/dashboard/invoicesModel.ts` as the default invoice link once the call sheet has
  that setting.
- Database: migration `supabase/migrations/20261212052932_contractor_invoices.sql`, tests in
  `supabase/tests/contractor_invoices_test.sql`. The edge function is `public-apply` (kind
  `invoice`).

## History import

`scripts/import-contractor-invoices.mjs` reads the tab as the Google Sheets API returns it
(`{ "values": [[header], [row], ...] }`), saved to a file. Keep that file outside the repository:
it holds contractors' personal and tax answers.

1. Profile (writes nothing):

   ```bash
   node scripts/import-contractor-invoices.mjs --input /path/to/form-responses.json
   ```

   It prints the row count, each Status value with what it becomes, the skipped rows and the
   values it could not parse. It prints row numbers and field names only, never names, amounts
   or tax answers.

2. Write:

   ```bash
   hq secrets exec --company goodo-studios --only VERDANOTE_NEW_SUPABASE_URL,VERDANOTE_NEW_SUPABASE_SERVICE_ROLE_KEY -- node scripts/import-contractor-invoices.mjs --input /path/to/form-responses.json --write
   ```

   It then checks that Verdanote holds one row for every row of the import.

### Mapping

| Sheet Status | Verdanote status |
| --- | --- |
| (blank) | Submitted |
| Approved | Approved |
| Paid | Paid |
| Rejected | Rejected |

An unknown Status stops the import before anything is written.

- The Timestamp is kept as the invoice's sent time, read in the sheet's time zone
  (America/Denver). A date with no time becomes noon that day.
- Both "Invoice upload" columns and the receipt column are kept as links to the Drive files.
  Files are not copied.
- An amount that is not a plain number (for example a date range with an amount in it) is kept
  as text on the row and left out of totals. A reimbursement amount that is not a number is kept
  in the staff notes.
- The sheet's two note columns ("Column 17", "Column 1") go into the staff notes.
- A row with answers but no legal name comes in as "(No name given)". Blank rows are skipped.
- The SSN or legal-entity answer goes into the staff-only table, like new submissions.

### Running it again

Each sheet row gets a key made from what the contractor sent (timestamp, legal name, amount,
invoice number and upload links). A row whose key is already stored is skipped, so running the
import again adds nothing. The status is not part of the key, so a status changed in the sheet
later does not create a second row. It also does not update the row: after the import, statuses
are kept in Verdanote.

### First run (2026-12-12)

The tab had 502 data rows. 501 were imported and 1 blank row was skipped. Status values: 318
blank (Submitted), 163 Paid, 10 Approved, 10 Rejected. 16 rows carry a repeated invoice number.
Six amounts were kept as text, one reimbursement amount was kept in the notes, and one row had
no legal name.

The Google Sheet is unchanged and keeps working until Matthew retires it. Tottax still reads it.

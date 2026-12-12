-- Contractor invoices (PRD US-043 and US-044): the public invoice form at /invoice, the staff
-- Invoices page under Production, and the import of the history from the "Form Responses" tab of
-- the "Contracts register" Google Sheet. It replaces the Google Form behind that sheet.
--
-- Who can do what
--   - Anyone (no login) fills in the form through the public-apply edge function (kind 'invoice').
--     Like the crew form, the function starts a draft (two hours, used once), checks limits per
--     address, a hidden field and a three second minimum fill time. The invoice and the receipt
--     go to the private bucket contractor-invoices on signed upload addresses made inside the
--     draft's own folder. The browser never reads or writes these tables.
--   - Staff (builder or employee) read invoices, open the files, and change the status with
--     set_contractor_invoice_status, which records who and when in contractor_invoice_status_events.
--     There is no direct update grant, so a status cannot change without that record.
--   - Clients and anon read nothing.
--
-- The tax answer ("Working under SSN or legal entity") lives in its own table,
-- contractor_invoice_private, which no list view joins. Staff read it one invoice at a time on the
-- detail view. The form never gets it back after the submit.
--
-- Statuses: submitted, approved, ready_to_pay, paid, rejected. Rejected matches the sheet's own
-- "Rejected" status (paused or rejected for a reason written in the notes). Nothing is ever rejected
-- automatically.
--
-- Repeated invoice numbers: the same contractor (legal name, case and spacing ignored) using the
-- same invoice number (case, spaces and # ignored) on more than one invoice is flagged on every one
-- of those rows by contractor_invoice_list.repeated_invoice_number. It is only a flag: some repeats
-- are on purpose.
--
-- History import: import_contractor_invoices(rows) is service role only. Each sheet row carries a
-- source_key, and a key that is already stored is skipped, so the import can run again and adds
-- nothing. Drive links of uploads are kept as links; files are not copied.
-- Tests: supabase/tests/contractor_invoices_test.sql.

-- ---------------------------------------------------------------------------- tables

create table public.contractor_invoices (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'form' check (source in ('form', 'sheet')),
  source_key text unique,
  legal_name text not null,
  role text,
  signed_contract text,
  state_or_country text,
  contract_month text,
  expense_category text,
  amount_due numeric(12, 2) check (amount_due is null or amount_due >= 0),
  amount_due_text text,
  payment_terms text,
  work_date text,
  client_name text,
  hours text,
  reimbursement_needed boolean,
  reimbursement_amount numeric(12, 2) check (reimbursement_amount is null or reimbursement_amount >= 0),
  invoice_due_date text,
  invoice_number text,
  invoice_file_path text,
  receipt_file_path text,
  invoice_links text[] not null default '{}'::text[],
  receipt_links text[] not null default '{}'::text[],
  status text not null default 'submitted'
    check (status in ('submitted', 'approved', 'ready_to_pay', 'paid', 'rejected')),
  status_changed_at timestamptz,
  status_changed_by uuid,
  staff_notes text,
  submitted_at timestamptz not null default now(),
  submitter_ip_hash text,
  contractor_key text generated always as (lower(regexp_replace(btrim(legal_name), '\s+', ' ', 'g'))) stored,
  invoice_number_key text generated always as
    (nullif(lower(regexp_replace(coalesce(invoice_number, ''), '[[:space:]#]+', '', 'g')), '')) stored
);
create index contractor_invoices_submitted_idx on public.contractor_invoices (submitted_at desc);
create index contractor_invoices_number_idx on public.contractor_invoices (contractor_key, invoice_number_key);
create index contractor_invoices_status_idx on public.contractor_invoices (status);

create table public.contractor_invoice_private (
  invoice_id uuid primary key references public.contractor_invoices (id) on delete cascade,
  tax_status text
);

create table public.contractor_invoice_status_events (
  id bigint generated always as identity primary key,
  invoice_id uuid not null references public.contractor_invoices (id) on delete cascade,
  from_status text,
  to_status text not null,
  changed_by uuid,
  changed_at timestamptz not null default now(),
  note text
);
create index contractor_invoice_status_events_invoice_idx
  on public.contractor_invoice_status_events (invoice_id, changed_at);

-- One row per form fill. Service role only.
create table public.contractor_invoice_drafts (
  id uuid primary key default gen_random_uuid(),
  ip_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  files integer not null default 0,
  reserved_bytes bigint not null default 0,
  submitted_at timestamptz
);
create index contractor_invoice_drafts_ip_idx on public.contractor_invoice_drafts (ip_hash, created_at);

-- ---------------------------------------------------------------------------- access

alter table public.contractor_invoices enable row level security;
alter table public.contractor_invoice_private enable row level security;
alter table public.contractor_invoice_status_events enable row level security;
alter table public.contractor_invoice_drafts enable row level security;

revoke all on table public.contractor_invoices from public, anon, authenticated;
revoke all on table public.contractor_invoice_private from public, anon, authenticated;
revoke all on table public.contractor_invoice_status_events from public, anon, authenticated;
revoke all on table public.contractor_invoice_drafts from public, anon, authenticated;

grant select, delete on table public.contractor_invoices to authenticated;
grant select on table public.contractor_invoice_private to authenticated;
grant select on table public.contractor_invoice_status_events to authenticated;

create policy "Staff read contractor_invoices" on public.contractor_invoices
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
-- Only a builder deletes (spam, test rows). Status changes go through set_contractor_invoice_status.
create policy "Builders delete contractor_invoices" on public.contractor_invoices
  for delete to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)));
create policy "Staff read contractor_invoice_private" on public.contractor_invoice_private
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
create policy "Staff read contractor_invoice_status_events" on public.contractor_invoice_status_events
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- The list the Invoices page reads. No tax answer, no address hash. security_invoker, so the
-- policies above decide who sees rows.
create view public.contractor_invoice_list
with (security_invoker = true) as
select
  i.id, i.source, i.legal_name, i.role, i.signed_contract, i.state_or_country, i.contract_month,
  i.expense_category, i.amount_due, i.amount_due_text, i.payment_terms, i.work_date, i.client_name,
  i.hours, i.reimbursement_needed, i.reimbursement_amount, i.invoice_due_date, i.invoice_number,
  i.invoice_file_path, i.receipt_file_path, i.invoice_links, i.receipt_links, i.status,
  i.status_changed_at, i.status_changed_by, i.staff_notes, i.submitted_at,
  (i.invoice_number_key is not null
    and count(*) over (partition by i.contractor_key, i.invoice_number_key) > 1) as repeated_invoice_number
from public.contractor_invoices i;
revoke all on table public.contractor_invoice_list from public, anon, authenticated;
grant select on table public.contractor_invoice_list to authenticated;

-- ---------------------------------------------------------------------------- staff status change

create or replace function public.set_contractor_invoice_status(p_invoice_id uuid, p_status text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old text;
begin
  if v_uid is null or not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('submitted', 'approved', 'ready_to_pay', 'paid', 'rejected') then
    raise exception 'unknown status' using errcode = '22023';
  end if;
  select status into v_old from public.contractor_invoices where id = p_invoice_id for update;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
  if v_old = p_status then
    return p_status;
  end if;
  update public.contractor_invoices
     set status = p_status, status_changed_at = now(), status_changed_by = v_uid
   where id = p_invoice_id;
  insert into public.contractor_invoice_status_events (invoice_id, from_status, to_status, changed_by, note)
  values (p_invoice_id, v_old, p_status, v_uid, left(nullif(btrim(coalesce(p_note, '')), ''), 1000));
  return p_status;
end;
$$;
revoke all on function public.set_contractor_invoice_status(uuid, text, text) from public, anon;
grant execute on function public.set_contractor_invoice_status(uuid, text, text) to authenticated;

create or replace function public.set_contractor_invoice_notes(p_invoice_id uuid, p_notes text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.contractor_invoices set staff_notes = left(nullif(btrim(coalesce(p_notes, '')), ''), 4000)
   where id = p_invoice_id;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_contractor_invoice_notes(uuid, text) from public, anon;
grant execute on function public.set_contractor_invoice_notes(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contractor-invoices', 'contractor-invoices', false, 20971520,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create policy "Staff read contractor-invoices" on storage.objects
  for select to authenticated
  using (bucket_id = 'contractor-invoices'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))));

-- ---------------------------------------------------------------------------- public form

-- Starts a draft. Null when this address started ten in the last hour.
create or replace function public.contractor_invoice_begin(p_ip_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_ip_hash is null or length(p_ip_hash) > 128 then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext('contractor_invoice_drafts'), hashtext(p_ip_hash));
  if (select count(*) from public.contractor_invoice_drafts where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 10 then
    return null;
  end if;
  insert into public.contractor_invoice_drafts (ip_hash) values (p_ip_hash) returning id into v_id;
  delete from public.contractor_invoice_drafts where created_at < now() - interval '30 days';
  return v_id;
end;
$$;
revoke all on function public.contractor_invoice_begin(text) from public, anon, authenticated;
grant execute on function public.contractor_invoice_begin(text) to service_role;

-- Reserves one file slot on a draft. Returns status ok, not_found, used, expired, too_many,
-- too_large or bad_type. Up to 6 files of 20 MB each per draft.
create or replace function public.contractor_invoice_reserve_file(p_draft_id uuid, p_size bigint, p_mime text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.contractor_invoice_drafts%rowtype;
begin
  select * into d from public.contractor_invoice_drafts where id = p_draft_id for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if d.submitted_at is not null then return jsonb_build_object('status', 'used'); end if;
  if now() > d.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if d.files >= 6 then return jsonb_build_object('status', 'too_many'); end if;
  if p_mime is null or not (p_mime = any (array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])) then
    return jsonb_build_object('status', 'bad_type');
  end if;
  if p_size is null or p_size < 1 or p_size > 20971520 then return jsonb_build_object('status', 'too_large'); end if;
  update public.contractor_invoice_drafts set files = files + 1, reserved_bytes = reserved_bytes + p_size where id = d.id;
  return jsonb_build_object('status', 'ok', 'bucket', 'contractor-invoices');
end;
$$;
revoke all on function public.contractor_invoice_reserve_file(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.contractor_invoice_reserve_file(uuid, bigint, text) to service_role;

-- A money answer: digits with an optional $ and commas. Null when empty, -1 when it is not a number.
create or replace function public.contractor_invoice_money(p_value text)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when nullif(btrim(coalesce(p_value, '')), '') is null then null
    when btrim(p_value) ~ '^\$?\s*[0-9][0-9,]*(\.[0-9]{1,2})?$'
      then round(replace(replace(replace(btrim(p_value), '$', ''), ',', ''), ' ', '')::numeric, 2)
    else -1
  end;
$$;
revoke all on function public.contractor_invoice_money(text) from public, anon, authenticated;
grant execute on function public.contractor_invoice_money(text) to service_role;

-- Final submit. The edge function has already checked that both paths (when given) are files in
-- this draft's own folder. Returns ok, not_found, used, expired, too_fast, too_many or
-- invalid:<field>. Nothing about the stored invoice is returned.
create or replace function public.contractor_invoice_submit(
  p_draft_id uuid,
  p_ip_hash text,
  p_payload jsonb,
  p_invoice_path text,
  p_receipt_path text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.contractor_invoice_drafts%rowtype;
  v_id uuid;
  v_name text;
  v_role text;
  v_tax text;
  v_state text;
  v_month text;
  v_category text;
  v_amount numeric;
  v_terms text;
  v_work_date text;
  v_client text;
  v_due text;
  v_number text;
  v_reimb_text text;
  v_reimb boolean;
  v_reimb_amount numeric;
begin
  select * into d from public.contractor_invoice_drafts where id = p_draft_id for update;
  if not found then return 'not_found'; end if;
  if d.submitted_at is not null then return 'used'; end if;
  if now() > d.expires_at then return 'expired'; end if;
  if now() - d.created_at < interval '3 seconds' then return 'too_fast'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then return 'invalid:payload'; end if;

  perform pg_advisory_xact_lock(hashtext('contractor_invoice_submit'), hashtext(p_ip_hash));
  if (select count(*) from public.contractor_invoice_drafts where ip_hash = p_ip_hash and submitted_at > now() - interval '1 hour') >= 10 then
    return 'too_many';
  end if;

  v_name := public.public_application_text(p_payload ->> 'legal_name', 200);
  v_role := public.public_application_text(p_payload ->> 'role', 100);
  v_tax := public.public_application_text(p_payload ->> 'tax_status', 200);
  v_state := public.public_application_text(p_payload ->> 'state_or_country', 100);
  v_month := public.public_application_text(p_payload ->> 'contract_month', 20);
  v_category := public.public_application_text(p_payload ->> 'expense_category', 100);
  v_amount := public.contractor_invoice_money(p_payload ->> 'amount_due');
  v_terms := public.public_application_text(p_payload ->> 'payment_terms', 200);
  v_work_date := public.public_application_text(p_payload ->> 'work_date', 200);
  v_client := public.public_application_text(p_payload ->> 'client_name', 200);
  v_due := public.public_application_text(p_payload ->> 'invoice_due_date', 40);
  v_number := public.public_application_text(p_payload ->> 'invoice_number', 100);
  v_reimb_text := lower(coalesce(public.public_application_text(p_payload ->> 'reimbursement_needed', 10), 'no'));
  v_reimb_amount := public.contractor_invoice_money(p_payload ->> 'reimbursement_amount');

  if v_name is null then return 'invalid:legal_name'; end if;
  if v_role is null then return 'invalid:role'; end if;
  if v_tax is null then return 'invalid:tax_status'; end if;
  if v_state is null then return 'invalid:state_or_country'; end if;
  if v_month is null or v_month not in ('January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December') then return 'invalid:contract_month'; end if;
  if v_category is null then return 'invalid:expense_category'; end if;
  if v_amount is null or v_amount <= 0 then return 'invalid:amount_due'; end if;
  if v_terms is null then return 'invalid:payment_terms'; end if;
  if v_work_date is null then return 'invalid:work_date'; end if;
  if v_client is null then return 'invalid:client_name'; end if;
  if v_due is null or v_due !~ '^\d{4}-\d{2}-\d{2}$' then return 'invalid:invoice_due_date'; end if;
  if v_number is null then return 'invalid:invoice_number'; end if;
  if v_reimb_text not in ('yes', 'no') then return 'invalid:reimbursement_needed'; end if;
  v_reimb := v_reimb_text = 'yes';
  if v_reimb and (v_reimb_amount is null or v_reimb_amount <= 0) then return 'invalid:reimbursement_amount'; end if;
  if v_reimb and p_receipt_path is null then return 'invalid:receipt'; end if;
  if p_invoice_path is not null and p_invoice_path not like 'invoices/' || p_draft_id::text || '/%' then return 'invalid:files'; end if;
  if p_receipt_path is not null and p_receipt_path not like 'invoices/' || p_draft_id::text || '/%' then return 'invalid:files'; end if;

  update public.contractor_invoice_drafts set submitted_at = now() where id = d.id;
  insert into public.contractor_invoices (
    id, source, legal_name, role, signed_contract, state_or_country, contract_month, expense_category,
    amount_due, payment_terms, work_date, client_name, hours, reimbursement_needed, reimbursement_amount,
    invoice_due_date, invoice_number, invoice_file_path, receipt_file_path, submitter_ip_hash)
  values (
    d.id, 'form', v_name, v_role, public.public_application_text(p_payload ->> 'signed_contract', 500), v_state, v_month,
    v_category, v_amount, v_terms, v_work_date, v_client, public.public_application_text(p_payload ->> 'hours', 40),
    v_reimb, case when v_reimb then v_reimb_amount else null end, v_due, v_number, p_invoice_path,
    case when v_reimb then p_receipt_path else null end, p_ip_hash)
  returning id into v_id;
  insert into public.contractor_invoice_private (invoice_id, tax_status) values (v_id, v_tax);
  insert into public.contractor_invoice_status_events (invoice_id, from_status, to_status, note)
  values (v_id, null, 'submitted', 'Submitted on the invoice form');
  return 'ok';
end;
$$;
revoke all on function public.contractor_invoice_submit(uuid, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.contractor_invoice_submit(uuid, text, jsonb, text, text) to service_role;

-- ---------------------------------------------------------------------------- history import

-- Writes sheet rows. Each element of p_rows is an object with source_key, legal_name, the invoice
-- fields, tax_status, status, submitted_at, invoice_links, receipt_links and staff_notes. A row
-- whose source_key is already stored is skipped. Returns {"inserted": n, "skipped": n}.
create or replace function public.import_contractor_invoices(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  v_id uuid;
  v_status text;
  v_inserted integer := 0;
  v_skipped integer := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a list' using errcode = '22023';
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_id := null;
    v_status := coalesce(r ->> 'status', 'submitted');
    if v_status not in ('submitted', 'approved', 'ready_to_pay', 'paid', 'rejected') then
      raise exception 'unknown status %', v_status using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(r ->> 'source_key', '')), '') is null or nullif(btrim(coalesce(r ->> 'legal_name', '')), '') is null then
      raise exception 'source_key and legal_name are required' using errcode = '22023';
    end if;
    insert into public.contractor_invoices (
      source, source_key, legal_name, role, signed_contract, state_or_country, contract_month, expense_category,
      amount_due, amount_due_text, payment_terms, work_date, client_name, hours, reimbursement_needed,
      reimbursement_amount, invoice_due_date, invoice_number, invoice_links, receipt_links, status, staff_notes,
      submitted_at)
    values (
      'sheet', r ->> 'source_key', btrim(r ->> 'legal_name'), r ->> 'role', r ->> 'signed_contract', r ->> 'state_or_country',
      r ->> 'contract_month', r ->> 'expense_category', (r ->> 'amount_due')::numeric, r ->> 'amount_due_text',
      r ->> 'payment_terms', r ->> 'work_date', r ->> 'client_name', r ->> 'hours', (r ->> 'reimbursement_needed')::boolean,
      (r ->> 'reimbursement_amount')::numeric, r ->> 'invoice_due_date', r ->> 'invoice_number',
      coalesce(array(select jsonb_array_elements_text(coalesce(r -> 'invoice_links', '[]'::jsonb))), '{}'::text[]),
      coalesce(array(select jsonb_array_elements_text(coalesce(r -> 'receipt_links', '[]'::jsonb))), '{}'::text[]),
      v_status, r ->> 'staff_notes', coalesce((r ->> 'submitted_at')::timestamptz, now()))
    on conflict (source_key) do nothing
    returning id into v_id;
    if v_id is null then
      v_skipped := v_skipped + 1;
    else
      v_inserted := v_inserted + 1;
      insert into public.contractor_invoice_private (invoice_id, tax_status) values (v_id, r ->> 'tax_status');
      insert into public.contractor_invoice_status_events (invoice_id, from_status, to_status, changed_at, note)
      values (v_id, null, v_status, coalesce((r ->> 'submitted_at')::timestamptz, now()), 'Imported from the Contracts register sheet');
    end if;
  end loop;
  return jsonb_build_object('inserted', v_inserted, 'skipped', v_skipped);
end;
$$;
revoke all on function public.import_contractor_invoices(jsonb) from public, anon, authenticated;
grant execute on function public.import_contractor_invoices(jsonb) to service_role;

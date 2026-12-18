-- US-057: the prop checklist knows what the studio already has, exports a buy list, and tracks
-- returns.
--
-- stock_status: 'have_it' or 'need_to_buy', set by the inventory matcher (a plain name match
--   against the Props inventory, never the AI) and changeable by a person. stock_overridden is
--   true once a person chose, so a later match never undoes their choice.
-- buy_link: the product link for a prop to buy (a suggested search link until a person pastes
--   the real product).
-- purchased_on, return_by, return_needed: a bought prop's purchase date, the last day it can go
--   back and a "return needed" flag. Rows with return_needed show on the production calendar.
--
-- sourcing (how it gets to the studio) stays a person's choice. No row is changed by this migration.
-- No explicit transaction: the Verdanote migration runner handles that.

alter table public.call_sheet_props
  add column if not exists stock_status text check (stock_status is null or stock_status in ('have_it', 'need_to_buy')),
  add column if not exists stock_overridden boolean not null default false,
  add column if not exists buy_link text check (buy_link is null or (char_length(buy_link) <= 500 and buy_link ~* '^https?://')),
  add column if not exists purchased_on date,
  add column if not exists return_by date,
  add column if not exists return_needed boolean not null default false;

create index if not exists call_sheet_props_return_idx on public.call_sheet_props (return_by) where return_needed;

comment on column public.call_sheet_props.stock_status is 'US-057: have_it or need_to_buy, from the Props inventory match or a person. Never the AI.';
comment on column public.call_sheet_props.return_by is 'US-057: last day a purchased prop can be returned. Shows on the production calendar while return_needed.';

-- US-049: creator legal name and LLC name.
--
-- Creators who contract through an LLC show one name on the contract register and another on
-- payments. dashboard_creators gets a legal name and an LLC name. The tracking row shows the
-- payee: the LLC when there is one, else the legal name, else the creator's name (worked out in
-- the app, so nothing here can fall out of step). Both columns are optional text, so every
-- existing creator keeps working and no row is rewritten.
--
-- No explicit transaction: the Verdanote migration runner handles that.

alter table public.dashboard_creators
  add column if not exists legal_name text,
  add column if not exists llc_name text;

alter table public.dashboard_creators
  drop constraint if exists dashboard_creators_legal_name_length,
  drop constraint if exists dashboard_creators_llc_name_length;
alter table public.dashboard_creators
  add constraint dashboard_creators_legal_name_length check (legal_name is null or char_length(legal_name) <= 200),
  add constraint dashboard_creators_llc_name_length check (llc_name is null or char_length(llc_name) <= 200);

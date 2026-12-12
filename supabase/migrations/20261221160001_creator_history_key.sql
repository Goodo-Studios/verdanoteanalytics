-- Monthly source coordinates guard replays. Staff edits remain authoritative.
ALTER TABLE public.creator_productions ADD COLUMN IF NOT EXISTS import_key text;
CREATE UNIQUE INDEX IF NOT EXISTS creator_productions_import_key ON public.creator_productions(import_key);

-- A re-created day is a different entry from the one an offline editor opened.
alter table public.mindtrack_entries add column entry_id uuid not null default gen_random_uuid();

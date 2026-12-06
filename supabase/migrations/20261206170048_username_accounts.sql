-- The registration endpoint is public. Bound the number of password hashes it
-- can request in a ten-minute window without retaining participant IPs.
create table public.mindtrack_registration_limits (
  bucket text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
alter table public.mindtrack_registration_limits enable row level security;
revoke all on public.mindtrack_registration_limits from public, anon, authenticated;
grant select,insert,update,delete on public.mindtrack_registration_limits to service_role;
create function public.mindtrack_allow_registration(p_bucket text) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  slot timestamptz := date_bin(interval '10 minutes', now(), timestamptz '2000-01-01');
  hits integer;
begin
  delete from public.mindtrack_registration_limits where window_start < slot;
  insert into public.mindtrack_registration_limits as limits values (p_bucket, slot, 1)
  on conflict (bucket) do update set attempts = case when limits.window_start = slot then limits.attempts+1 else 1 end,
    window_start = slot returning attempts into hits;
  return hits <= 100;
end $$;
revoke all on function public.mindtrack_allow_registration(text) from public,anon,authenticated;
grant execute on function public.mindtrack_allow_registration(text) to service_role;

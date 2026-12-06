-- Keep legacy users for in-place conversion. Reject newly created guest accounts.
create function public.mindtrack_reject_guest() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'MindTrack requires a participant account';
end $$;
revoke all on function public.mindtrack_reject_guest() from public,anon,authenticated;
create trigger mindtrack_require_signup before insert on auth.users
for each row when (new.is_anonymous) execute function public.mindtrack_reject_guest();

-- Existing anonymous sessions also use the authenticated Postgres role.
do $$
declare t text;
begin
  foreach t in array array['mindtrack_participants','mindtrack_entries','mindtrack_device_links','mindtrack_push_subscriptions'] loop
    execute format('create policy permanent_account on public.%I as restrictive for all to authenticated
      using ((select auth.jwt()->>''is_anonymous'') = ''false'')
      with check ((select auth.jwt()->>''is_anonymous'') = ''false'')', t);
  end loop;
end $$;

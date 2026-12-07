-- Only remove the diary version the participant has already saved locally.
create function public.mindtrack_withdraw_snapshot(p_versions jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := public.mindtrack_owner();
  participant_exists boolean;
  current_versions jsonb;
begin
  if auth.uid() is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  -- The parent lock blocks new entries through their foreign key. Row locks
  -- also serialize edits to existing days until the comparison and delete finish.
  perform 1 from public.mindtrack_participants where user_id = owner_id for update;
  participant_exists := found;
  if participant_exists then
    perform 1 from public.mindtrack_entries where user_id = owner_id order by day for update;
  end if;
  select coalesce(jsonb_object_agg(day::text, updated_at), '{}'::jsonb) into current_versions
    from public.mindtrack_entries where user_id = owner_id;
  if current_versions is distinct from p_versions then return false; end if;
  if participant_exists then
    delete from public.mindtrack_participants where user_id = owner_id;
  end if;
  delete from public.mindtrack_push_subscriptions where user_id = owner_id;
  return true;
end;
$$;
revoke all on function public.mindtrack_withdraw_snapshot(jsonb) from public, anon;
grant execute on function public.mindtrack_withdraw_snapshot(jsonb) to authenticated;

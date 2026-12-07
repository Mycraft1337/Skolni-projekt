-- Receipts outlive diary deletion so a disconnected client cannot replay a
-- successful creation. They contain no answers and expire with the account.
create table public.mindtrack_save_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  entry_id uuid,
  morning_stamp timestamptz,
  evening_stamp timestamptz,
  primary key(user_id, request_id)
);
alter table public.mindtrack_save_receipts enable row level security;
revoke all on public.mindtrack_save_receipts from public, anon, authenticated;

create function public.mindtrack_initial_save(p_request uuid, p_day date, p_record jsonb default null, p_parts text[] default '{}')
returns setof public.mindtrack_entries
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := public.mindtrack_owner();
  first_request boolean;
  receipt public.mindtrack_save_receipts;
  entry public.mindtrack_entries;
  remove_morning boolean;
  remove_evening boolean;
begin
  if auth.uid() is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  insert into public.mindtrack_save_receipts(user_id,request_id) values(owner_id,p_request)
    on conflict do nothing;
  first_request := found;
  select * into strict receipt from public.mindtrack_save_receipts
    where user_id=owner_id and request_id=p_request for update;

  if p_record is not null and first_request then
    if (p_record->>'day')::date is distinct from p_day then raise exception 'Invalid day'; end if;
    insert into public.mindtrack_participants(user_id,consent_version)
      values(owner_id,'2026-11-v3-auto-notice') on conflict do nothing;
    select * into strict entry from public.mindtrack_save_entry(p_record,p_parts);
    update public.mindtrack_save_receipts set entry_id=entry.entry_id,
      morning_stamp=case when 'morning'=any(p_parts) then entry.morning_received_at end,
      evening_stamp=case when 'evening'=any(p_parts) then entry.evening_received_at end
      where user_id=owner_id and request_id=p_request;
    return next entry;
    return;
  end if;

  select * into entry from public.mindtrack_entries
    where user_id=owner_id and day=p_day and entry_id=receipt.entry_id for update;
  if not found then return; end if;
  if p_record is not null then
    return next entry;
    return;
  end if;

  -- A local discard can cancel only the answers acknowledged by this receipt.
  -- Keep another device's morning, evening, or subsequent correction intact.
  remove_morning := coalesce(entry.morning_received_at=receipt.morning_stamp,false);
  remove_evening := coalesce(entry.evening_received_at=receipt.evening_stamp,false);
  if (remove_morning or entry.sleep_hours is null) and (remove_evening or entry.social_minutes is null) then
    delete from public.mindtrack_entries where user_id=owner_id and day=p_day;
  elsif remove_morning then
    update public.mindtrack_entries set sleep_hours=null,sleep_quality=null,before_bed=null,bed_minutes=null,morning_recorded_at=null
      where user_id=owner_id and day=p_day;
  elsif remove_evening then
    update public.mindtrack_entries set social_minutes=null,mood=null,evening_recorded_at=null
      where user_id=owner_id and day=p_day;
  end if;
  update public.mindtrack_save_receipts set entry_id=null,morning_stamp=null,evening_stamp=null
    where user_id=owner_id and request_id=p_request;
end;
$$;
revoke all on function public.mindtrack_initial_save(uuid,date,jsonb,text[]) from public,anon;
grant execute on function public.mindtrack_initial_save(uuid,date,jsonb,text[]) to authenticated;

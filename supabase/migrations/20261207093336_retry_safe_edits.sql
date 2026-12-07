-- An edit receipt survives deletion of the diary day. It contains no answers.
create schema if not exists mindtrack_private;
grant usage on schema mindtrack_private to authenticated;
create table mindtrack_private.edit_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  entry_id uuid,
  primary key (user_id, request_id)
);
alter table mindtrack_private.edit_receipts enable row level security;
revoke all on mindtrack_private.edit_receipts from public, anon, authenticated;
grant select, insert on mindtrack_private.edit_receipts to authenticated;
create policy read_own_edits on mindtrack_private.edit_receipts for select to authenticated
  using (user_id = (select public.mindtrack_owner()));
create policy record_own_edits on mindtrack_private.edit_receipts for insert to authenticated
  with check (user_id = (select public.mindtrack_owner()) and (select auth.jwt()->>'is_anonymous') = 'false');

create function public.mindtrack_edit_entry(p_request uuid, p_day date, p_entry uuid, p_patch jsonb)
returns setof public.mindtrack_entries language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := public.mindtrack_owner();
  current_entry public.mindtrack_entries;
  edited public.mindtrack_entries;
  original_id uuid;
begin
  if auth.uid() is null or (auth.jwt()->>'is_anonymous') is distinct from 'false' then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  select * into current_entry from public.mindtrack_entries
    where user_id=owner_id and day=p_day and (p_entry is null or entry_id=p_entry) for update;
  insert into mindtrack_private.edit_receipts(user_id,request_id,entry_id)
    values(owner_id,p_request,current_entry.entry_id) on conflict do nothing;
  if not found then
    select entry_id into original_id from mindtrack_private.edit_receipts
      where user_id=owner_id and request_id=p_request;
    if original_id=current_entry.entry_id then return next current_entry; end if;
    return;
  end if;
  if current_entry.entry_id is null then return; end if;

  -- Missing keys retain the locked row's values. Explicit null clears a field.
  select * into edited from jsonb_populate_record(current_entry,p_patch);
  update public.mindtrack_entries set social_minutes=edited.social_minutes, mood=edited.mood,
    sleep_hours=edited.sleep_hours, sleep_quality=edited.sleep_quality, before_bed=edited.before_bed,
    bed_minutes=edited.bed_minutes, morning_recorded_at=edited.morning_recorded_at,
    evening_recorded_at=edited.evening_recorded_at
    where user_id=owner_id and day=p_day and entry_id=current_entry.entry_id returning * into current_entry;
  if found then return next current_entry; end if;
end;
$$;
revoke all on function public.mindtrack_edit_entry(uuid,date,uuid,jsonb) from public, anon;
grant execute on function public.mindtrack_edit_entry(uuid,date,uuid,jsonb) to authenticated;

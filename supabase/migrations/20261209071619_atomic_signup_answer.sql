-- The participant and Auth rows are written in one transaction. Check the
-- parent at commit so the signup trigger can consume (and strip) the answer
-- before Auth persists the new user or returns their metadata.
alter table public.mindtrack_participants
  alter constraint mindtrack_participants_user_id_fkey deferrable initially deferred;

create function mindtrack_private.store_signup_answer()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  answer text := new.raw_app_meta_data->>'mindtrack_signup_answer';
  owner_id uuid;
begin
  if answer is null or answer not in ('boy','girl','undisclosed') then
    raise exception 'Invalid study answer' using errcode = '22023';
  end if;
  select link.owner_id into owner_id from public.mindtrack_device_links as link
    where link.device_id = new.id;
  insert into public.mindtrack_participants as p (user_id, consent_version, study_gender)
    values (coalesce(owner_id, new.id), '2026-11-v3-auto-notice', answer)
    on conflict (user_id) do update set study_gender = excluded.study_gender
      where p.study_gender is null;
  new.raw_app_meta_data := new.raw_app_meta_data - 'mindtrack_signup_answer';
  return new;
end;
$$;
revoke all on function mindtrack_private.store_signup_answer() from public, anon, authenticated;
create trigger mindtrack_store_signup_answer
  before insert or update of raw_app_meta_data on auth.users for each row
  when (new.raw_app_meta_data ? 'mindtrack_signup_answer')
  execute function mindtrack_private.store_signup_answer();

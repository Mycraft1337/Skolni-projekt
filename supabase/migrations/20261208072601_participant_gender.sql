alter table public.mindtrack_participants add column study_gender text
  check (study_gender in ('boy','girl','undisclosed'));

grant update (study_gender) on public.mindtrack_participants to authenticated;
create policy participant_update_gender on public.mindtrack_participants for update to authenticated
  using (user_id=(select public.mindtrack_owner()))
  with check (user_id=(select public.mindtrack_owner()));

create function public.mindtrack_answer_gender(p_owner uuid, p_answer text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or (auth.jwt()->>'is_anonymous') is distinct from 'false'
     or p_owner is distinct from public.mindtrack_owner() then
    raise exception 'Sign in required' using errcode='42501';
  end if;
  if p_answer is null or p_answer not in ('boy','girl','undisclosed') then
    raise exception 'Invalid answer' using errcode='22023';
  end if;
  insert into public.mindtrack_participants as p(user_id,consent_version,study_gender)
    values(p_owner,'2026-11-v3-auto-notice',p_answer)
    on conflict (user_id) do update set study_gender=excluded.study_gender
      where p.study_gender is null;
end;
$$;
revoke all on function public.mindtrack_answer_gender(uuid,text) from public,anon;
grant execute on function public.mindtrack_answer_gender(uuid,text) to authenticated;

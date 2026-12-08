alter policy participant_update_gender on public.mindtrack_participants
  using (user_id=(select public.mindtrack_owner()) and (select auth.jwt()->>'is_anonymous')='false')
  with check (user_id=(select public.mindtrack_owner()) and (select auth.jwt()->>'is_anonymous')='false');

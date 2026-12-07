alter policy read_own_edits on mindtrack_private.edit_receipts
  using (user_id = (select public.mindtrack_owner()) and (select auth.jwt()->>'is_anonymous') = 'false');

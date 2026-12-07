create or replace function public.mindtrack_receive_times() returns trigger language plpgsql set search_path='' as $$
begin
 if TG_OP='INSERT' then
  new.morning_received_at:=case when new.sleep_hours is not null then now() end;
  new.evening_received_at:=case when new.social_minutes is not null then now() end;
 else
  new.morning_received_at:=old.morning_received_at; new.evening_received_at:=old.evening_received_at;
  if (new.sleep_hours,new.sleep_quality,new.before_bed,new.bed_minutes,new.morning_recorded_at) is distinct from
     (old.sleep_hours,old.sleep_quality,old.before_bed,old.bed_minutes,old.morning_recorded_at) then new.morning_received_at:=now();end if;
  if (new.social_minutes,new.mood,new.evening_recorded_at) is distinct from
     (old.social_minutes,old.mood,old.evening_recorded_at) then new.evening_received_at:=now();end if;
 end if;
 if new.sleep_hours is null then new.morning_received_at:=null;end if;
 if new.social_minutes is null then new.evening_received_at:=null;end if;
 return new;
end $$;

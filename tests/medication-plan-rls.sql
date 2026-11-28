-- Integration verification only: all synthetic users and rows are rolled back.
begin;
do $$ begin
  if exists(select 1 from auth.users where id in ('f90d123a-62cc-45bc-aec6-f01757b00201','f90d123a-62cc-45bc-aec6-f01757b00202')) then
    raise exception 'Fixture IDs already exist; do not proceed';
  end if;
end $$;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('f90d123a-62cc-45bc-aec6-f01757b00201','authenticated','authenticated','yakbang-plan-fixture-a@example.invalid','{"provider":"google","providers":["google"]}','{}',now(),now()),
('f90d123a-62cc-45bc-aec6-f01757b00202','authenticated','authenticated','yakbang-plan-fixture-b@example.invalid','{"provider":"google","providers":["google"]}','{}',now(),now());
insert into public.yakbang_user_medicines(user_id,item_seq,item_name)
values ('f90d123a-62cc-45bc-aec6-f01757b00202','999000002','Synthetic verification only B');

set local role authenticated;
do $$
declare
  schedule jsonb := '{"startDate":"2026-11-07","daysSupply":7,"dosesPerDay":3,"unitsPerDose":0.5,"unitLabel":"정","reminderTimes":["08:00","20:00"],"timezone":"Asia/Seoul","reminderEnabled":true}';
  invalid_plan jsonb;
  affected integer;
begin
  perform set_config('request.jwt.claims','{"sub":"f90d123a-62cc-45bc-aec6-f01757b00201","role":"authenticated"}',true);
  insert into public.yakbang_user_medicines(user_id,item_seq,item_name)
    values ('f90d123a-62cc-45bc-aec6-f01757b00201','999000001','Synthetic verification only A');
  update public.yakbang_user_medicines set medication_plan=schedule where item_seq='999000001';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Own update failed'; end if;
  if not exists(select 1 from public.yakbang_user_medicines where item_seq='999000001' and medication_plan=schedule) then raise exception 'Own plan read failed'; end if;
  if exists(select 1 from public.yakbang_user_medicines where item_seq='999000002') then raise exception 'Other owner readable'; end if;
  update public.yakbang_user_medicines set medication_plan=schedule where item_seq='999000002';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Other owner update allowed'; end if;
  begin
    insert into public.yakbang_user_medicines(user_id,item_seq,item_name) values ('f90d123a-62cc-45bc-aec6-f01757b00202','999000003','Forged owner');
    raise exception 'Forged owner insert allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.yakbang_user_medicines set item_name='Overwritten' where item_seq='999000001';
    raise exception 'Product metadata update allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.yakbang_user_medicines set user_id='f90d123a-62cc-45bc-aec6-f01757b00202' where item_seq='999000001';
    raise exception 'Owner reassignment allowed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.yakbang_user_medicines(user_id,item_seq,item_name,medication_plan) values ('f90d123a-62cc-45bc-aec6-f01757b00201','999000003','Unapproved insert column',schedule);
    raise exception 'Plan insert column unexpectedly granted';
  exception when insufficient_privilege then null; end;
  for invalid_plan in select value from jsonb_array_elements(jsonb_build_array(
    '{}'::jsonb, 'null'::jsonb, schedule || '{"startDate":"2026-02-29"}', schedule || '{"startDate":"2026-13-01"}',
    schedule || '{"daysSupply":0}', schedule || '{"daysSupply":366}', schedule || '{"daysSupply":1.5}', schedule || '{"daysSupply":"7"}',
    schedule || '{"dosesPerDay":13}', schedule || '{"dosesPerDay":1.5}', schedule || '{"unitsPerDose":0.25}', schedule || '{"unitsPerDose":11}',
    schedule || '{"unitLabel":"mg"}', schedule || '{"reminderTimes":["24:00"]}', schedule || '{"reminderTimes":["08:00","08:00"]}',
    schedule || '{"reminderTimes":[]}', schedule || '{"timezone":"Not/AZone"}', schedule || '{"reminderEnabled":null}', schedule || '{"unexpected":"field"}'
  )) loop
    begin
      update public.yakbang_user_medicines set medication_plan=invalid_plan where item_seq='999000001';
      raise exception 'Malformed plan accepted';
    exception when check_violation then null; end;
  end loop;
  update public.yakbang_user_medicines set medication_plan=schedule || '{"dosesPerDay":null,"unitsPerDose":null,"unitLabel":null,"reminderTimes":[],"reminderEnabled":false}' where item_seq='999000001';
  update public.yakbang_user_medicines set learned_at=now() where item_seq='999000001';
  if not exists(select 1 from public.yakbang_user_medicines where item_seq='999000001' and learned_at is not null) then raise exception 'Existing learning update regressed'; end if;
  update public.yakbang_user_medicines set medication_plan=null where item_seq='999000001';
  if not exists(select 1 from public.yakbang_user_medicines where item_seq='999000001' and medication_plan is null) then raise exception 'Plan removal failed'; end if;
  perform set_config('request.jwt.claims','{"sub":"f90d123a-62cc-45bc-aec6-f01757b00202","role":"authenticated"}',true);
  if exists(select 1 from public.yakbang_user_medicines where item_seq='999000001') then raise exception 'Cross-account read allowed'; end if;
  update public.yakbang_user_medicines set medication_plan=schedule where item_seq='999000002';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Second account own update failed'; end if;
end $$;

set local role anon;
do $$ begin
  begin
    perform medication_plan from public.yakbang_user_medicines where item_seq='999000001';
    raise exception 'Anonymous private read allowed';
  exception when insufficient_privilege then null; end;
  begin
    update public.yakbang_user_medicines set medication_plan=null where item_seq='999000001';
    raise exception 'Anonymous private update allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.yakbang_valid_medication_plan(null);
    raise exception 'Anonymous function execution allowed';
  exception when insufficient_privilege then null; end;
end $$;
rollback;

select 'medication plan RLS and constraints passed; rolled back' as result,
  (select count(*) from auth.users where id in ('f90d123a-62cc-45bc-aec6-f01757b00201','f90d123a-62cc-45bc-aec6-f01757b00202')) as remaining_fixture_users,
  (select count(*) from public.yakbang_user_medicines where user_id in ('f90d123a-62cc-45bc-aec6-f01757b00201','f90d123a-62cc-45bc-aec6-f01757b00202')) as remaining_fixture_medicines;

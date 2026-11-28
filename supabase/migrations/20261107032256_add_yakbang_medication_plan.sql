-- User-confirmed schedule only; approved product usage is never a personal prescription.
-- Validate direct REST writes as well as writes through the application API.
create function public.yakbang_valid_medication_plan(plan jsonb)
returns boolean
language plpgsql stable security invoker
set search_path = pg_catalog
as $$
declare
  start_day date;
  time_value jsonb;
begin
  if plan is null then return true; end if;
  if jsonb_typeof(plan) <> 'object' or octet_length(plan::text) > 2000 then return false; end if;
  if (select count(*) from jsonb_object_keys(plan)) <> 8
    or not (plan ?& array['startDate','daysSupply','dosesPerDay','unitsPerDose','unitLabel','reminderTimes','timezone','reminderEnabled']) then return false; end if;
  if jsonb_typeof(plan->'startDate') <> 'string' or (plan->>'startDate') !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' then return false; end if;
  start_day := make_date(substring(plan->>'startDate',1,4)::integer, substring(plan->>'startDate',6,2)::integer, substring(plan->>'startDate',9,2)::integer);
  if jsonb_typeof(plan->'daysSupply') <> 'number' or (plan->>'daysSupply')::numeric not between 1 and 365
    or trunc((plan->>'daysSupply')::numeric) <> (plan->>'daysSupply')::numeric then return false; end if;
  if plan->'dosesPerDay' <> 'null'::jsonb then
    if jsonb_typeof(plan->'dosesPerDay') <> 'number' or (plan->>'dosesPerDay')::numeric not between 1 and 12
      or trunc((plan->>'dosesPerDay')::numeric) <> (plan->>'dosesPerDay')::numeric then return false; end if;
  end if;
  if plan->'unitsPerDose' <> 'null'::jsonb then
    if jsonb_typeof(plan->'unitsPerDose') <> 'number' or (plan->>'unitsPerDose')::numeric not between 0.5 and 10
      or trunc((plan->>'unitsPerDose')::numeric * 2) <> (plan->>'unitsPerDose')::numeric * 2 then return false; end if;
  end if;
  if plan->'unitLabel' <> 'null'::jsonb and (jsonb_typeof(plan->'unitLabel') <> 'string' or plan->>'unitLabel' not in ('정','캡슐','포','회')) then return false; end if;
  if jsonb_typeof(plan->'reminderTimes') <> 'array' then return false; end if;
  if jsonb_array_length(plan->'reminderTimes') > 12 then return false; end if;
  for time_value in select value from jsonb_array_elements(plan->'reminderTimes') loop
    if jsonb_typeof(time_value) <> 'string' or (time_value #>> '{}') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
  end loop;
  if (select count(distinct value) from jsonb_array_elements(plan->'reminderTimes')) <> jsonb_array_length(plan->'reminderTimes') then return false; end if;
  if jsonb_typeof(plan->'reminderEnabled') <> 'boolean'
    or ((plan->>'reminderEnabled')::boolean and jsonb_array_length(plan->'reminderTimes') = 0) then return false; end if;
  if jsonb_typeof(plan->'timezone') <> 'string' or length(plan->>'timezone') > 100
    or (plan->>'timezone') !~ '^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+.-]+)+)$'
    or not exists (select 1 from pg_timezone_names where name = plan->>'timezone') then return false; end if;
  return true;
exception when others then return false;
end;
$$;
revoke all on function public.yakbang_valid_medication_plan(jsonb) from public, anon;
grant execute on function public.yakbang_valid_medication_plan(jsonb) to authenticated;

alter table public.yakbang_user_medicines
  add column medication_plan jsonb,
  add constraint yakbang_medication_plan_valid check (public.yakbang_valid_medication_plan(medication_plan));

-- Existing SELECT + UPDATE owner policies already have USING and WITH CHECK.
-- Do not grant broad UPDATE or INSERT access, which could overwrite product identity.
grant update (medication_plan) on public.yakbang_user_medicines to authenticated;
comment on column public.yakbang_user_medicines.medication_plan is
  'Optional user-confirmed supply, quantities and reminder preferences. Calendar-day remaining amounts are estimates, not actual adherence or a prescribed dose. NULL means no plan.';
comment on table public.yakbang_user_medicines is
  'User-selected medicine identities, learning completion and optional user-confirmed medication plan. Product labels are display snapshots; official education facts must be re-fetched. No photos or conditions.';

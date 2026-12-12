-- v2: 세부 권한 + 사용 시간 제한
-- 권한: 전체 관리자(role='admin')는 모든 권한 + 직원 관리 + 시간 제한 없음.
--       기사(role='tech')에게는 아래 권한을 하나씩 줄 수 있음.
--   import   엑셀 입고리스트 불러오기
--   export   엑셀 내보내기 · 내역서 모아 받기
--   delete   제품 · 묶음 지우기
--   models   모델별 부속품 · 부품 관리
--   team     기사별 실적 비교 보기
--   backup   백업 만들기 · 불러오기
--   hours    사용 시간 · 휴일 · 추가 허용 관리
--   anytime  시간 제한 없이 사용
-- 사용 시간: 기본 평일 08:25 ~ 17:35 (서울 시간), 휴일 제외. 관리자가 전체 직원에게 시간을 추가로 열 수 있음.

alter table public.staff add column if not exists perms text[] not null default '{}';
grant select (perms) on public.staff to authenticated;

create table if not exists public.holidays (
  day date primary key,
  name text not null default '휴일'
);
create table if not exists public.extra_hours (
  id bigint generated always as identity primary key,
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  note text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists extra_hours_end on public.extra_hours (end_at);
alter table public.holidays enable row level security;
alter table public.extra_hours enable row level security;
revoke all on public.holidays, public.extra_hours from anon, authenticated;
grant all on public.holidays, public.extra_hours to service_role;

-- 기본 사용 시간 설정 (없으면 평일 08:25~17:35)
insert into public.app_settings (key, value, updated_by)
values ('hours', '{"start":"08:25","end":"17:35","days":[1,2,3,4,5]}', 'system')
on conflict (key) do nothing;

-- 공휴일 (2026 · 2027). 대체공휴일 포함. 관리자가 앱에서 더하고 뺄 수 있음
insert into public.holidays (day, name) values
  ('2026-01-01', '신정'), ('2026-02-16', '설날 연휴'), ('2026-02-17', '설날'), ('2026-02-18', '설날 연휴'),
  ('2026-03-01', '삼일절'), ('2026-03-02', '삼일절 대체공휴일'), ('2026-05-05', '어린이날'),
  ('2026-05-24', '부처님 오신 날'), ('2026-05-25', '부처님 오신 날 대체공휴일'), ('2026-06-03', '지방선거일'),
  ('2026-06-06', '현충일'), ('2026-08-15', '광복절'), ('2026-08-17', '광복절 대체공휴일'),
  ('2026-09-24', '추석 연휴'), ('2026-09-25', '추석'), ('2026-09-26', '추석 연휴'),
  ('2026-10-03', '개천절'), ('2026-10-05', '개천절 대체공휴일'), ('2026-10-09', '한글날'), ('2026-12-25', '성탄절'),
  ('2027-01-01', '신정'), ('2027-02-06', '설날 연휴'), ('2027-02-07', '설날'), ('2027-02-08', '설날 연휴'),
  ('2027-02-09', '설날 대체공휴일'), ('2027-03-01', '삼일절'), ('2027-05-05', '어린이날'),
  ('2027-05-13', '부처님 오신 날'), ('2027-06-06', '현충일'), ('2027-08-15', '광복절'), ('2027-08-16', '광복절 대체공휴일'),
  ('2027-09-14', '추석 연휴'), ('2027-09-15', '추석'), ('2027-09-16', '추석 연휴'),
  ('2027-10-03', '개천절'), ('2027-10-04', '개천절 대체공휴일'), ('2027-10-09', '한글날'), ('2027-10-11', '한글날 대체공휴일'),
  ('2027-12-25', '성탄절'), ('2027-12-27', '성탄절 대체공휴일')
on conflict (day) do nothing;

-- ───────── 권한 확인 ─────────
create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.active
    and (s.role = 'admin' or p = any(s.perms)))
$$;

-- 이 직원이 지금 앱을 쓸 수 있는 시간인지 (서울 시간 기준)
create or replace function public.can_use(p_uid uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare s public.staff; cfg jsonb; k timestamp := (now() at time zone 'Asia/Seoul'); st time; en time;
begin
  select * into s from public.staff where id = p_uid and active;
  if s.id is null then return false; end if;
  if s.role = 'admin' or 'anytime' = any(s.perms) then return true; end if;
  if exists (select 1 from public.extra_hours e where now() >= e.start_at and now() < e.end_at) then return true; end if;
  select value into cfg from public.app_settings where key = 'hours';
  st := coalesce(cfg->>'start', '08:25')::time;
  en := coalesce(cfg->>'end', '17:35')::time;
  if not (extract(isodow from k)::int = any (coalesce(
      (select array_agg(x::int) from jsonb_array_elements_text(cfg->'days') x), '{1,2,3,4,5}'))) then return false; end if;
  if exists (select 1 from public.holidays h where h.day = k::date) then return false; end if;
  return k::time >= st and k::time < en;
end $$;

create or replace function public.can_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_use(auth.uid())
$$;

-- 앱이 로그인 상태 · 권한 · 사용 시간을 한 번에 받아 감
create or replace function public.my_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.staff;
begin
  select * into s from public.staff where id = auth.uid();
  if s.id is null then return jsonb_build_object('active', false); end if;
  return jsonb_build_object(
    'id', s.id, 'ini', s.ini, 'role', s.role, 'perms', to_jsonb(s.perms), 'active', s.active,
    'can_use', public.can_use(s.id), 'now', now(),
    'hours', (select value from public.app_settings where key = 'hours'),
    'holidays', coalesce((select jsonb_agg(jsonb_build_object('day', h.day, 'name', h.name) order by h.day)
      from public.holidays h where h.day >= (now() at time zone 'Asia/Seoul')::date - 1), '[]'),
    'extra', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'start_at', e.start_at, 'end_at', e.end_at, 'note', e.note, 'by', e.created_by) order by e.start_at)
      from public.extra_hours e where e.end_at > now()), '[]')
  );
end $$;

-- ───────── 읽기: 사용 시간 안에서만 ─────────
drop policy if exists batches_read on public.batches;
create policy batches_read on public.batches for select to authenticated using ((select public.can_work()));
drop policy if exists items_read on public.items;
create policy items_read on public.items for select to authenticated using ((select public.can_work()));
drop policy if exists settings_read on public.app_settings;
create policy settings_read on public.app_settings for select to authenticated using ((select public.can_work()));
drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated using ((select public.can_work()));

drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated using (bucket_id = 'photos' and (select public.can_work()));
drop policy if exists photos_write on storage.objects;
create policy photos_write on storage.objects for insert to authenticated with check (bucket_id = 'photos' and (select public.can_work()));
drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects for delete to authenticated using (bucket_id = 'photos' and (select public.can_work()));

-- ───────── 쓰기 함수: 사용 시간 · 권한 확인 ─────────
create or replace function public.save_item(p_id text, p_data jsonb, p_base int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; r public.items;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if not public.can_work() then raise exception 'closed' using errcode = '42501'; end if;
  select * into r from public.items where id = p_id for update;
  if not found then
    insert into public.items (id, batch_id, data, version, updated_by)
    values (p_id, p_data->>'batchId', p_data, 1, me.ini);
    return jsonb_build_object('status', 'ok', 'version', 1);
  end if;
  if r.deleted_at is not null then return jsonb_build_object('status', 'deleted'); end if;
  if r.version <> p_base then
    return jsonb_build_object('status', 'conflict', 'version', r.version, 'data', r.data,
      'updated_by', r.updated_by, 'updated_at', r.updated_at);
  end if;
  update public.items set data = p_data, batch_id = p_data->>'batchId', version = r.version + 1,
    updated_at = now(), updated_by = me.ini where id = p_id;
  return jsonb_build_object('status', 'ok', 'version', r.version + 1);
end $$;

create or replace function public.insert_items(p_items jsonb)
returns text[] language plpgsql security definer set search_path = '' as $$
declare me public.staff; ids text[];
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if not public.can_work() then raise exception 'closed' using errcode = '42501'; end if;
  with ins as (
    insert into public.items (id, batch_id, data, version, updated_by)
    select x->>'id', x->>'batchId', x, 1, me.ini from jsonb_array_elements(p_items) x
    on conflict (id) do nothing returning id
  ) select coalesce(array_agg(id), '{}') into ids from ins;
  return ids;
end $$;

create or replace function public.save_batch(p_batch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; r public.batches;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if not public.can_work() then raise exception 'closed' using errcode = '42501'; end if;
  select * into r from public.batches where id = p_batch->>'id' for update;
  if not found then
    insert into public.batches (id, data, updated_by) values (p_batch->>'id', p_batch, me.ini);
    return jsonb_build_object('status', 'ok', 'version', 1);
  end if;
  if r.deleted_at is not null then return jsonb_build_object('status', 'deleted'); end if;
  update public.batches set data = p_batch, version = r.version + 1, updated_at = now(), updated_by = me.ini where id = r.id;
  return jsonb_build_object('status', 'ok', 'version', r.version + 1);
end $$;

create or replace function public.delete_items(p_ids text[])
returns int language plpgsql security definer set search_path = '' as $$
declare me public.staff; n int;
begin
  if not public.has_perm('delete') then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.can_work() then raise exception 'closed' using errcode = '42501'; end if;
  me := public.my_staff();
  update public.items set deleted_at = now(), version = version + 1, updated_at = now(), updated_by = me.ini
  where id = any(p_ids) and deleted_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.delete_batch(p_id text)
returns int language plpgsql security definer set search_path = '' as $$
declare me public.staff; n int;
begin
  if not public.has_perm('delete') then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.can_work() then raise exception 'closed' using errcode = '42501'; end if;
  me := public.my_staff();
  update public.items set deleted_at = now(), version = version + 1, updated_at = now(), updated_by = me.ini
  where batch_id = p_id and deleted_at is null;
  get diagnostics n = row_count;
  update public.batches set deleted_at = now(), version = version + 1, updated_at = now(), updated_by = me.ini
  where id = p_id and deleted_at is null;
  return n;
end $$;

-- 공용 설정: models(모델 목록) → models 권한, hours(기본 사용 시간) → hours 권한
create or replace function public.save_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; v int;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if p_key = 'models' then
    if not public.has_perm('models') then raise exception 'not_admin' using errcode = '42501'; end if;
  elsif p_key = 'hours' then
    if not public.has_perm('hours') then raise exception 'not_admin' using errcode = '42501'; end if;
    if not (p_value ? 'start' and p_value ? 'end' and jsonb_typeof(p_value->'days') = 'array'
      and (p_value->>'start')::time < (p_value->>'end')::time) then raise exception 'bad_hours'; end if;
  else raise exception 'bad_key'; end if;
  insert into public.app_settings (key, value, updated_by) values (p_key, p_value, me.ini)
  on conflict (key) do update set value = excluded.value, version = public.app_settings.version + 1,
    updated_at = now(), updated_by = me.ini
  returning version into v;
  return jsonb_build_object('status', 'ok', 'version', v);
end $$;

-- 추가 허용 시간 (전체 직원)
create or replace function public.add_extra_hours(p_start timestamptz, p_end timestamptz, p_note text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me public.staff; nid bigint;
begin
  if not public.has_perm('hours') then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_end <= p_start then raise exception 'bad_range'; end if;
  if p_end - p_start > interval '7 days' then raise exception 'too_long'; end if;
  me := public.my_staff();
  insert into public.extra_hours (start_at, end_at, note, created_by) values (p_start, p_end, nullif(trim(p_note), ''), me.ini)
  returning id into nid;
  return nid;
end $$;
create or replace function public.del_extra_hours(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm('hours') then raise exception 'not_admin' using errcode = '42501'; end if;
  delete from public.extra_hours where id = p_id;
end $$;

-- 휴일 더하기 · 빼기
create or replace function public.set_holiday(p_day date, p_name text, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_perm('hours') then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_on then
    insert into public.holidays (day, name) values (p_day, coalesce(nullif(trim(p_name), ''), '휴일'))
    on conflict (day) do update set name = excluded.name;
  else delete from public.holidays where day = p_day; end if;
end $$;

revoke execute on function public.has_perm(text), public.can_use(uuid), public.can_work(), public.my_status(),
  public.add_extra_hours(timestamptz, timestamptz, text), public.del_extra_hours(bigint), public.set_holiday(date, text, boolean)
  from public, anon;
grant execute on function public.has_perm(text), public.can_work(), public.my_status(),
  public.add_extra_hours(timestamptz, timestamptz, text), public.del_extra_hours(bigint), public.set_holiday(date, text, boolean)
  to authenticated;
grant execute on function public.can_use(uuid) to service_role;
revoke execute on function public.can_use(uuid) from authenticated;

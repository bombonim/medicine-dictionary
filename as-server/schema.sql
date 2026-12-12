-- AS 수리내역 서버 (Supabase · 서울)
-- 모든 기록은 여기 저장. 앱(기기)에는 사본만 둠.
-- 쓰기는 전부 아래 함수(RPC)로만 하고, 표에 직접 쓰는 건 막음.

-- ───────── 직원 ─────────
create table if not exists public.staff (
  id uuid primary key references auth.users(id) on delete cascade,
  ini text not null unique check (ini ~ '^[A-Z0-9가-힣]{1,6}$'),
  role text not null default 'tech' check (role in ('tech', 'admin')),
  active boolean not null default true,
  failed_count int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

-- ───────── 입고 묶음 · 제품(수리 기록) · 공용 설정 ─────────
create table if not exists public.batches (
  id text primary key,
  data jsonb not null,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text,
  deleted_at timestamptz
);
create table if not exists public.items (
  id text primary key,
  batch_id text,
  data jsonb not null,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text,
  deleted_at timestamptz
);
create index if not exists items_updated_at on public.items (updated_at);
create index if not exists items_batch on public.items (batch_id);
create index if not exists batches_updated_at on public.batches (updated_at);
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- ───────── 권한 도우미 ─────────
create or replace function public.my_staff() returns public.staff
language sql stable security definer set search_path = '' as $$
  select s.* from public.staff s where s.id = auth.uid() and s.active
$$;
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.active)
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.active and s.role = 'admin')
$$;

-- ───────── 읽기 권한 (로그인한 직원만) ─────────
alter table public.staff enable row level security;
alter table public.batches enable row level security;
alter table public.items enable row level security;
alter table public.app_settings enable row level security;

drop policy if exists staff_read on public.staff;
create policy staff_read on public.staff for select to authenticated using (public.is_staff());
drop policy if exists batches_read on public.batches;
create policy batches_read on public.batches for select to authenticated using (public.is_staff());
drop policy if exists items_read on public.items;
create policy items_read on public.items for select to authenticated using (public.is_staff());
drop policy if exists settings_read on public.app_settings;
create policy settings_read on public.app_settings for select to authenticated using (public.is_staff());

-- 새 프로젝트는 표 권한이 자동으로 주어지지 않아서 직접 정함
revoke all on public.staff, public.batches, public.items, public.app_settings from anon, authenticated;
grant all on public.staff, public.batches, public.items, public.app_settings to service_role;
grant select on public.batches, public.items, public.app_settings to authenticated;
-- 직원 표에서 잠금 정보는 숨김 (보여 줄 칸만 허용)
grant select (id, ini, role, active, last_login_at, created_at) on public.staff to authenticated;

-- ───────── 쓰기 함수 ─────────
-- 제품 한 건 저장. p_base = 내가 마지막으로 받은 버전 (새 제품이면 0)
-- 결과: {status:'ok', version} | {status:'conflict', version, data, updated_by, updated_at} | {status:'deleted'}
create or replace function public.save_item(p_id text, p_data jsonb, p_base int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; r public.items;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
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

-- 엑셀 불러오기 등 여러 건 새로 넣기 (이미 있는 id는 건너뜀). 결과: 실제로 넣은 id 목록
create or replace function public.insert_items(p_items jsonb)
returns text[] language plpgsql security definer set search_path = '' as $$
declare me public.staff; ids text[];
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  with ins as (
    insert into public.items (id, batch_id, data, version, updated_by)
    select x->>'id', x->>'batchId', x, 1, me.ini from jsonb_array_elements(p_items) x
    on conflict (id) do nothing returning id
  ) select coalesce(array_agg(id), '{}') into ids from ins;
  return ids;
end $$;

-- 입고 묶음 넣기 · 고치기 (지운 묶음은 되살리지 않음)
create or replace function public.save_batch(p_batch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; r public.batches;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  select * into r from public.batches where id = p_batch->>'id' for update;
  if not found then
    insert into public.batches (id, data, updated_by) values (p_batch->>'id', p_batch, me.ini);
    return jsonb_build_object('status', 'ok', 'version', 1);
  end if;
  if r.deleted_at is not null then return jsonb_build_object('status', 'deleted'); end if;
  update public.batches set data = p_batch, version = r.version + 1, updated_at = now(), updated_by = me.ini where id = r.id;
  return jsonb_build_object('status', 'ok', 'version', r.version + 1);
end $$;

-- 지우기 (관리자만). 실제로 지우지 않고 지운 표시만 해서, 다른 기기가 되살리지 못하게 함
create or replace function public.delete_items(p_ids text[])
returns int language plpgsql security definer set search_path = '' as $$
declare me public.staff; n int;
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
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
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  me := public.my_staff();
  update public.items set deleted_at = now(), version = version + 1, updated_at = now(), updated_by = me.ini
  where batch_id = p_id and deleted_at is null;
  get diagnostics n = row_count;
  update public.batches set deleted_at = now(), version = version + 1, updated_at = now(), updated_by = me.ini
  where id = p_id and deleted_at is null;
  return n;
end $$;

-- 공용 설정(모델별 부속품·부품 목록 등). 모델 목록은 직원 누구나 고칠 수 있음
create or replace function public.save_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare me public.staff; v int;
begin
  me := public.my_staff();
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if p_key not in ('models') then raise exception 'bad_key'; end if;
  insert into public.app_settings (key, value, updated_by) values (p_key, p_value, me.ini)
  on conflict (key) do update set value = excluded.value, version = public.app_settings.version + 1,
    updated_at = now(), updated_by = me.ini
  returning version into v;
  return jsonb_build_object('status', 'ok', 'version', v);
end $$;

revoke execute on function public.save_item(text, jsonb, int), public.insert_items(jsonb), public.save_batch(jsonb),
  public.delete_items(text[]), public.delete_batch(text), public.save_setting(text, jsonb),
  public.my_staff(), public.is_staff(), public.is_admin() from public, anon;
grant execute on function public.save_item(text, jsonb, int), public.insert_items(jsonb), public.save_batch(jsonb),
  public.delete_items(text[]), public.delete_batch(text), public.save_setting(text, jsonb),
  public.my_staff(), public.is_staff(), public.is_admin() to authenticated;

-- ───────── 실시간 반영 ─────────
do $$ begin
  begin alter publication supabase_realtime add table public.items; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.batches; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.app_settings; exception when duplicate_object then null; end;
end $$;

-- ───────── 사진 (비공개 저장소) ─────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists photos_read on storage.objects;
create policy photos_read on storage.objects for select to authenticated using (bucket_id = 'photos' and public.is_staff());
drop policy if exists photos_write on storage.objects;
create policy photos_write on storage.objects for insert to authenticated with check (bucket_id = 'photos' and public.is_staff());
drop policy if exists photos_delete on storage.objects;
create policy photos_delete on storage.objects for delete to authenticated using (bucket_id = 'photos' and public.is_staff());

-- 이니셜 바꾸기 (서버 함수 "staff"에서만 호출): 직원 이니셜과 이전 수리 기록의 담당 기사를 한꺼번에 바꿈
create or replace function public.rename_tech(p_old text, p_new text, p_id uuid, p_by text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.staff set ini = p_new where id = p_id;
  update public.items set data = jsonb_set(data, '{tech}', to_jsonb(p_new)), version = version + 1,
    updated_at = now(), updated_by = p_by
  where data->>'tech' = p_old and deleted_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.rename_tech(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.rename_tech(text, text, uuid, text) to service_role;

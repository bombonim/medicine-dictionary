-- v5: 직원 종류 (관리자 · 기사 · 기사 외 직원) · 업무 권한 · 직원 삭제 (2026-12)
-- schema_v4_paid.sql 다음에 실행. 여러 번 실행해도 됨.
-- · role: admin(관리자) / tech(기사) / staff(기사 외 직원)
-- · 업무 권한: intake(입고 정보 입력) repair(수리 기록) happy(해피콜) pay(입금 확인) ship(출고 완료)
--   기사는 해피콜 · 입금 확인을 받을 수 없음
-- · 지운 직원의 이니셜은 다시 쓰지 못하게 남겨 둠

alter table public.staff drop constraint if exists staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('tech', 'staff', 'admin'));

create table if not exists public.deleted_ini (
  ini text primary key,
  deleted_at timestamptz not null default now(),
  deleted_by text
);
alter table public.deleted_ini enable row level security;
grant all on public.deleted_ini to service_role;

-- 지금 있는 기사: 예전처럼 입고 정보 · 수리 기록 · 출고를 계속 하도록 권한을 채움. 해피콜 · 입금 확인은 뺌
update public.staff
   set perms = array(select distinct x from unnest(perms || array['intake', 'repair', 'ship']) x where x not in ('happy', 'pay'))
 where role = 'tech' and not ('intake' = any(perms) and 'repair' = any(perms) and 'ship' = any(perms));
update public.staff set perms = array(select x from unnest(perms) x where x not in ('happy', 'pay'))
 where role = 'tech' and (perms && array['happy', 'pay']);

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.id = auth.uid() and s.active
    and (s.role = 'admin' or (p = any(s.perms) and not (s.role = 'tech' and p in ('happy', 'pay')))))
$$;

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
  -- 해피콜 · 입금 확인 · 출고는 그 권한이 있는 사람만 (관리자는 전부)
  -- 단, 수리 결과를 부품 대기 등으로 바꾸면서 기록을 지우는 건 수리 권한으로 됨 (입금 확인 기록은 'pay'만)
  if coalesce((r.data->>'paid')::boolean, false) is distinct from coalesce((p_data->>'paid')::boolean, false)
     and not public.has_perm('pay') then
    raise exception 'no_pay' using errcode = '42501';
  end if;
  if coalesce((r.data->>'happyCall')::boolean, false) is distinct from coalesce((p_data->>'happyCall')::boolean, false)
     and not public.has_perm('happy')
     and not (coalesce((p_data->>'happyCall')::boolean, false) = false and coalesce(p_data->>'status', '') <> 'done') then
    raise exception 'no_happy' using errcode = '42501';
  end if;
  if coalesce((r.data->>'shipped')::boolean, false) is distinct from coalesce((p_data->>'shipped')::boolean, false)
     and not public.has_perm('ship')
     and not (coalesce((p_data->>'shipped')::boolean, false) = false and coalesce(p_data->>'status', '') <> 'done') then
    raise exception 'no_ship' using errcode = '42501';
  end if;
  if r.version <> p_base then
    return jsonb_build_object('status', 'conflict', 'version', r.version, 'data', r.data,
      'updated_by', r.updated_by, 'updated_at', r.updated_at);
  end if;
  update public.items set data = p_data, batch_id = p_data->>'batchId', version = r.version + 1,
    updated_at = now(), updated_by = me.ini where id = p_id;
  return jsonb_build_object('status', 'ok', 'version', r.version + 1);
end $$;


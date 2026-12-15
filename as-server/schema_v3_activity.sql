-- AS 수리내역 서버 v3: 활동 기록 (누가 · 언제 · 무엇을 했는지) · 2년 보관 후 자동 삭제
-- 기록은 서버가 직접 남김. 앱(직원)은 이 표를 읽지도 쓰지도 못하고, 관리자만 get_activity로 읽음.
-- schema.sql, schema_v2_perms_hours.sql 다음에 실행. 여러 번 실행해도 됨.

create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text,                       -- 직원 이니셜 (로그인 실패는 입력한 이니셜)
  actor_id uuid,
  action text not null,
  target_id text,                   -- 제품 id · 직원 id · 날짜 등
  target text,                      -- 사람이 읽는 이름 (가린 고객명 · 모델 / 직원 이니셜)
  detail jsonb not null default '{}'::jsonb,
  ip text                           -- 접속지 (서버가 받은 요청의 주소)
);
alter table public.activity_log add column if not exists ip text;
create index if not exists activity_at on public.activity_log (at desc);
create index if not exists activity_actor on public.activity_log (actor, at desc);
create index if not exists activity_target on public.activity_log (target_id, at desc);
alter table public.activity_log enable row level security;
revoke all on public.activity_log from anon, authenticated;
grant all on public.activity_log to service_role;

-- ───────── 도우미 ─────────
create or replace function public.item_label(d jsonb) returns text
language sql immutable set search_path = '' as $$
  select nullif(concat_ws(' · ', nullif(d->>'name', ''), nullif(d->>'model', '')), '')
$$;

-- 두 JSON 객체에서 바뀐 칸만: {칸: [전, 후]} (매번 바뀌는 시각 칸은 뺌)
create or replace function public.jsonb_changes(a jsonb, b jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(a->k, b->k)), '{}'::jsonb)
  from (select jsonb_object_keys(coalesce(a, '{}'::jsonb)) k
        union select jsonb_object_keys(coalesce(b, '{}'::jsonb))) keys
  where k not in ('updatedAt', 'createdAt', 'happyCallAt', 'shippedAt', 'doneAt')
    and (a->k) is distinct from (b->k)
$$;
-- 고객 이름 · 연락처는 값을 남기지 않고 "바뀜"만 표시 (기록이 고객 정보 사본이 되지 않게)
create or replace function public.mask_changes(c jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, case when k in ('name', 'phone4') then '["(바뀜)", "(바뀜)"]'::jsonb else v end), '{}'::jsonb)
  from jsonb_each(c) e(k, v)
$$;

-- 요청한 기기의 주소 (Supabase가 넘겨 주는 요청 헤더에서)
create or replace function public.req_ip() returns text
language sql stable set search_path = '' as $$
  select nullif(split_part(coalesce(
    nullif(current_setting('request.headers', true), '')::json->>'x-forwarded-for',
    nullif(current_setting('request.headers', true), '')::json->>'x-real-ip', ''), ',', 1), '')
$$;

-- 보관 기간: 2년. 지난 기록은 새 기록을 남길 때 가끔(약 50번에 1번) 한꺼번에 지움
create or replace function public.purge_activity() returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.activity_log where at < now() - interval '2 years';
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.log_act(p_actor text, p_actor_id uuid, p_action text,
  p_target_id text, p_target text, p_detail jsonb, p_ip text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.activity_log (actor, actor_id, action, target_id, target, detail, ip)
  values (p_actor, p_actor_id, p_action, p_target_id, p_target, coalesce(p_detail, '{}'::jsonb),
    coalesce(p_ip, public.req_ip()));
  if random() < 0.02 then perform public.purge_activity(); end if;
end $$;

-- ───────── 제품: 넣기 (엑셀 200건이면 한 줄로) ─────────
create or replace function public.trg_items_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; r record; blabel text;
begin
  select count(*) into n from nt;
  if n = 0 then return null; end if;
  select * into r from nt limit 1;
  if n = 1 then
    perform public.log_act(r.updated_by, auth.uid(), 'add', r.id, public.item_label(r.data), '{}'::jsonb);
  else
    select b.data->>'label' into blabel from public.batches b where b.id = r.batch_id;
    perform public.log_act(r.updated_by, auth.uid(), 'import', r.batch_id, blabel,
      jsonb_build_object('count', n, 'file', (select b.data->>'fileName' from public.batches b where b.id = r.batch_id)));
  end if;
  return null;
end $$;

-- ───────── 제품: 고치기 · 지우기 ─────────
-- 한 건: 무엇이 바뀌었는지 남김. 같은 사람이 10분 안에 같은 제품을 이어서 고치면(자동 저장) 한 줄로 합침
-- 여러 건(묶음 지우기 · 이니셜 변경): 건수만 한 줄로
create or replace function public.trg_items_upd() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n int; o record; w record; ch jsonb; act text; prev public.activity_log; merged jsonb; k text;
begin
  select count(*) into n from nt;
  if n = 0 then return null; end if;
  if n > 1 then
    select * into w from nt limit 1;
    if (select count(*) from nt join ot using (id) where nt.deleted_at is not null and ot.deleted_at is null) = n then
      perform public.log_act(w.updated_by, auth.uid(), 'delete_many', w.batch_id,
        (select b.data->>'label' from public.batches b where b.id = w.batch_id), jsonb_build_object('count', n));
    else
      perform public.log_act(w.updated_by, auth.uid(), 'edit_many', null, null, jsonb_build_object('count', n,
        'fields', (select jsonb_agg(distinct k2) from nt join ot using (id),
                   jsonb_object_keys(public.jsonb_changes(ot.data, nt.data)) k2)));
    end if;
    return null;
  end if;

  select * into w from nt limit 1;
  select * into o from ot where id = w.id;
  if w.deleted_at is not null and o.deleted_at is null then
    perform public.log_act(w.updated_by, auth.uid(), 'delete', w.id, public.item_label(w.data), '{}'::jsonb);
    return null;
  end if;
  ch := public.mask_changes(public.jsonb_changes(o.data, w.data));
  if ch = '{}'::jsonb then return null; end if;

  act := case
    when coalesce(o.data->>'status', '') not in ('done', 'hold') and w.data->>'status' = 'done' then 'repair_done'
    when coalesce(o.data->>'status', '') <> 'hold' and w.data->>'status' = 'hold' then 'repair_hold'
    when coalesce((o.data->>'happyCall')::boolean, false) = false and (w.data->>'happyCall')::boolean then 'happycall'
    when (o.data->>'happyCall')::boolean and coalesce((w.data->>'happyCall')::boolean, false) = false then 'happycall_undo'
    when coalesce((o.data->>'shipped')::boolean, false) = false and (w.data->>'shipped')::boolean then 'ship'
    when (o.data->>'shipped')::boolean and coalesce((w.data->>'shipped')::boolean, false) = false then 'ship_undo'
    else 'edit' end;

  if act = 'edit' then
    select * into prev from public.activity_log where target_id = w.id order by id desc limit 1;
    if found and prev.action = 'edit' and prev.actor is not distinct from w.updated_by
       and prev.at > now() - interval '10 minutes' then
      merged := coalesce(prev.detail->'changes', '{}'::jsonb);
      for k in select jsonb_object_keys(ch) loop
        if merged ? k then merged := jsonb_set(merged, array[k], jsonb_build_array(merged->k->0, ch->k->1));
        else merged := merged || jsonb_build_object(k, ch->k); end if;
        if (merged->k->0) is not distinct from (merged->k->1) and k not in ('name', 'phone4') then merged := merged - k; end if;
      end loop;
      if merged = '{}'::jsonb then delete from public.activity_log where id = prev.id;
      else update public.activity_log set at = now(), target = public.item_label(w.data),
        detail = jsonb_build_object('changes', merged) where id = prev.id; end if;
      return null;
    end if;
  end if;
  perform public.log_act(w.updated_by, auth.uid(), act, w.id, public.item_label(w.data), jsonb_build_object('changes', ch));
  return null;
end $$;

drop trigger if exists items_log_ins on public.items;
create trigger items_log_ins after insert on public.items
  referencing new table as nt for each statement execute function public.trg_items_ins();
drop trigger if exists items_log_upd on public.items;
create trigger items_log_upd after update on public.items
  referencing old table as ot new table as nt for each statement execute function public.trg_items_upd();

-- ───────── 입고 묶음 이름 바꾸기 ─────────
create or replace function public.trg_batches_upd() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null and (old.data->>'label') is distinct from (new.data->>'label') then
    perform public.log_act(new.updated_by, auth.uid(), 'batch_rename', new.id, new.data->>'label',
      jsonb_build_object('changes', jsonb_build_object('label', jsonb_build_array(old.data->'label', new.data->'label'))));
  end if;
  return null;
end $$;
drop trigger if exists batches_log_upd on public.batches;
create trigger batches_log_upd after update on public.batches for each row execute function public.trg_batches_upd();

-- ───────── 공용 설정 (사용 시간 · 모델 목록) ─────────
create or replace function public.trg_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d jsonb; ov jsonb := case when tg_op = 'UPDATE' then old.value end;
begin
  if new.key = 'hours' then d := jsonb_build_object('before', ov, 'after', new.value);
  elsif jsonb_typeof(new.value) = 'object' and (ov is null or jsonb_typeof(ov) = 'object') then
    d := jsonb_build_object(
      'added', (select jsonb_agg(k) from jsonb_object_keys(new.value) k where not coalesce(ov, '{}'::jsonb) ? k),
      'removed', (select jsonb_agg(k) from jsonb_object_keys(coalesce(ov, '{}'::jsonb)) k where not new.value ? k),
      'changed', (select jsonb_agg(k) from jsonb_object_keys(new.value) k where ov ? k and ov->k is distinct from new.value->k));
  else d := '{}'::jsonb; end if;
  perform public.log_act(new.updated_by, auth.uid(), 'setting_' || new.key, new.key, null, d);
  return null;
end $$;
drop trigger if exists settings_log on public.app_settings;
create trigger settings_log after insert or update on public.app_settings for each row execute function public.trg_settings();

-- ───────── 휴일 · 추가 허용 시간 ─────────
create or replace function public.trg_holidays() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me public.staff := public.my_staff();
begin
  if tg_op = 'DELETE' then
    perform public.log_act(me.ini, me.id, 'holiday_del', old.day::text, old.name, '{}'::jsonb);
  else
    perform public.log_act(me.ini, me.id, 'holiday_add', new.day::text, new.name, '{}'::jsonb);
  end if;
  return null;
end $$;
drop trigger if exists holidays_log on public.holidays;
create trigger holidays_log after insert or update or delete on public.holidays for each row execute function public.trg_holidays();

create or replace function public.trg_extra() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me public.staff := public.my_staff(); r public.extra_hours;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  perform public.log_act(coalesce(me.ini, r.created_by), me.id, case when tg_op = 'DELETE' then 'extra_del' else 'extra_add' end,
    r.id::text, r.note, jsonb_build_object('start', r.start_at, 'end', r.end_at));
  return null;
end $$;
drop trigger if exists extra_log on public.extra_hours;
create trigger extra_log after insert or delete on public.extra_hours for each row execute function public.trg_extra();

-- ───────── 앱에서만 일어나는 일 (엑셀 · PDF 내려받기, 백업) ─────────
create or replace function public.log_event(p_action text, p_detail jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare me public.staff := public.my_staff();
begin
  if me.id is null then raise exception 'not_staff' using errcode = '42501'; end if;
  if p_action not in ('export_excel', 'export_pdf', 'backup', 'restore', 'logout') then raise exception 'bad_action'; end if;
  if length(coalesce(p_detail, '{}'::jsonb)::text) > 2000 then p_detail := '{}'::jsonb; end if;
  perform public.log_act(me.ini, me.id, p_action, null, null, p_detail);
end $$;

-- ───────── 관리자만 읽기 ─────────
create or replace function public.get_activity(p_from timestamptz, p_to timestamptz, p_actor text, p_target text, p_limit int)
returns setof public.activity_log language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'not_admin' using errcode = '42501'; end if;
  return query select * from public.activity_log a
    where (p_from is null or a.at >= p_from) and (p_to is null or a.at < p_to)
      and (p_actor is null or a.actor = p_actor) and (p_target is null or a.target_id = p_target)
    order by a.at desc, a.id desc limit least(greatest(coalesce(p_limit, 300), 1), 1000);
end $$;

revoke execute on function public.log_act(text, uuid, text, text, text, jsonb, text), public.purge_activity(), public.item_label(jsonb),
  public.jsonb_changes(jsonb, jsonb), public.trg_items_ins(), public.trg_items_upd(), public.trg_batches_upd(),
  public.trg_settings(), public.trg_holidays(), public.trg_extra(),
  public.log_event(text, jsonb), public.get_activity(timestamptz, timestamptz, text, text, int) from public, anon;
revoke execute on function public.log_act(text, uuid, text, text, text, jsonb, text) from authenticated;
revoke execute on function public.purge_activity() from authenticated;
grant execute on function public.log_act(text, uuid, text, text, text, jsonb, text), public.purge_activity() to service_role;
grant execute on function public.log_event(text, jsonb), public.get_activity(timestamptz, timestamptz, text, text, int) to authenticated;

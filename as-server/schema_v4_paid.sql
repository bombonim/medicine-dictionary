-- v4: 유상 수리 입금 확인 (2026-12)
-- schema.sql, schema_v2_perms_hours.sql, schema_v3_activity.sql 다음에 실행. 여러 번 실행해도 됨.
-- · 활동 기록: 입금 확인 / 입금 확인 취소를 따로 남김, 입금 시각 칸은 기록에서 뺌
-- · save_item: 입금 칸(paid)을 바꾸는 저장은 'pay' 권한자 · 관리자만

create or replace function public.jsonb_changes(a jsonb, b jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(a->k, b->k)), '{}'::jsonb)
  from (select jsonb_object_keys(coalesce(a, '{}'::jsonb)) k
        union select jsonb_object_keys(coalesce(b, '{}'::jsonb))) keys
  where k not in ('updatedAt', 'createdAt', 'happyCallAt', 'shippedAt', 'doneAt', 'paidAt')
    and (a->k) is distinct from (b->k)
$$;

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
    when coalesce((o.data->>'paid')::boolean, false) = false and (w.data->>'paid')::boolean then 'paid'
    when (o.data->>'paid')::boolean and coalesce((w.data->>'paid')::boolean, false) = false
         and coalesce((w.data->>'happyCall')::boolean, false) then 'paid_undo'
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
  -- 입금 확인 · 취소는 'pay' 권한(또는 관리자)만
  if coalesce((r.data->>'paid')::boolean, false) is distinct from coalesce((p_data->>'paid')::boolean, false)
     and not public.has_perm('pay') then
    raise exception 'no_pay' using errcode = '42501';
  end if;
  if r.version <> p_base then
    return jsonb_build_object('status', 'conflict', 'version', r.version, 'data', r.data,
      'updated_by', r.updated_by, 'updated_at', r.updated_at);
  end if;
  update public.items set data = p_data, batch_id = p_data->>'batchId', version = r.version + 1,
    updated_at = now(), updated_by = me.ini where id = p_id;
  return jsonb_build_object('status', 'ok', 'version', r.version + 1);
end $$;


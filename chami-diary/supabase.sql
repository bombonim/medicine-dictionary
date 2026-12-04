-- 참이의 하루: 건강 기록 공유용 Supabase 설정 (SQL Editor에서 한 번 실행)
create table if not exists public.chami_health (
  space text not null,
  id text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at bigint not null,
  server_at timestamptz not null default now(),
  primary key (space, id)
);
alter table public.chami_health enable row level security;

create or replace function public.chami_pull(p_space text, p_since timestamptz)
returns setof public.chami_health
language sql security definer set search_path = public as $$
  select * from chami_health
  where space = p_space and length(p_space) >= 20
    and server_at > coalesce(p_since, 'epoch'::timestamptz)
  order by server_at;
$$;

create or replace function public.chami_push(p_space text, p_rows jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(p_space) < 20 then raise exception 'bad space'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows'; end if;
  insert into chami_health (space, id, data, deleted, updated_at, server_at)
  select p_space, r->>'id', r->'data', coalesce((r->>'deleted')::boolean, false),
         (r->>'updated_at')::bigint, now()
  from jsonb_array_elements(p_rows) r
  on conflict (space, id) do update
    set data = excluded.data, deleted = excluded.deleted,
        updated_at = excluded.updated_at, server_at = now()
    where chami_health.updated_at < excluded.updated_at;
end $$;

revoke all on function public.chami_pull(text, timestamptz) from public;
revoke all on function public.chami_push(text, jsonb) from public;
grant execute on function public.chami_pull(text, timestamptz) to anon;
grant execute on function public.chami_push(text, jsonb) to anon;

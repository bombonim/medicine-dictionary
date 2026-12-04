-- 참이의 하루: 공유 2단계 (호스트 + 등록된 한 명, 게시물 공유, 작성자만 수정·삭제)
-- supabase.sql 을 이미 실행한 프로젝트에서 SQL Editor로 한 번 실행하세요. 여러 번 실행해도 괜찮아요.

-- 공유 멤버: 호스트 1명 + 등록한 1명
create table if not exists public.chami_members (
  space text not null,
  device text not null,
  name text not null,
  role text not null check (role in ('host', 'guest')),
  created_at timestamptz not null default now(),
  primary key (space, device)
);
alter table public.chami_members enable row level security;

-- 사진 게시물 (사진 파일은 Cloudflare R2, 여기엔 글·태그·사진 이름)
create table if not exists public.chami_posts (
  space text not null,
  id text not null,
  author text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at bigint not null,
  server_at timestamptz not null default now(),
  primary key (space, id)
);
alter table public.chami_posts enable row level security;

-- 예전(1단계) 함수는 기기 확인 없이 열려 있으니 지움
drop function if exists public.chami_pull(text, timestamptz);
drop function if exists public.chami_push(text, jsonb);

create or replace function public.chami_is_member(p_space text, p_device text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from chami_members where space = p_space and device = p_device);
$$;

-- 등록: 공유 코드를 처음 쓰는 기기는 호스트, 그다음 한 기기는 게스트, 그 뒤로는 잠김
create or replace function public.chami_register(p_space text, p_device text, p_name text, p_join boolean)
returns setof public.chami_members
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if length(p_space) < 20 or length(p_device) < 16 then raise exception 'bad input'; end if;
  if length(coalesce(trim(p_name), '')) = 0 or length(p_name) > 20 then raise exception 'bad name'; end if;
  perform pg_advisory_xact_lock(hashtext(p_space));
  if exists (select 1 from chami_members where space = p_space and device = p_device) then
    update chami_members set name = trim(p_name) where space = p_space and device = p_device;
  else
    select count(*) into n from chami_members where space = p_space;
    if n = 0 then
      -- 코드 입력(p_join)으로는 호스트가 될 수 없음: 없는 코드
      if p_join and not exists (select 1 from chami_health where space = p_space) then raise exception 'no such code'; end if;
      insert into chami_members (space, device, name, role) values (p_space, p_device, trim(p_name), 'host');
    elsif n = 1 then
      insert into chami_members (space, device, name, role) values (p_space, p_device, trim(p_name), 'guest');
    else
      raise exception 'code locked';
    end if;
  end if;
  return query select * from chami_members where space = p_space order by created_at;
end $$;

create or replace function public.chami_members_of(p_space text, p_device text)
returns setof public.chami_members
language sql stable security definer set search_path = public as $$
  select * from chami_members where space = p_space and chami_is_member(p_space, p_device) order by created_at;
$$;

-- 호스트가 게스트 연결 해제
create or replace function public.chami_kick(p_space text, p_device text, p_target text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from chami_members where space = p_space and device = p_device and role = 'host') then raise exception 'not host'; end if;
  delete from chami_members where space = p_space and device = p_target and role = 'guest';
end $$;

-- 건강 기록: 멤버만, 누구나 수정 가능
create or replace function public.chami_health_pull(p_space text, p_device text, p_since timestamptz)
returns setof public.chami_health
language sql stable security definer set search_path = public as $$
  select * from chami_health
  where space = p_space and chami_is_member(p_space, p_device)
    and server_at > coalesce(p_since, 'epoch'::timestamptz)
  order by server_at;
$$;

create or replace function public.chami_health_push(p_space text, p_device text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not chami_is_member(p_space, p_device) then raise exception 'not member'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows'; end if;
  insert into chami_health (space, id, data, deleted, updated_at, server_at)
  select p_space, r->>'id', r->'data', coalesce((r->>'deleted')::boolean, false), (r->>'updated_at')::bigint, now()
  from jsonb_array_elements(p_rows) r
  on conflict (space, id) do update
    set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at, server_at = now()
    where chami_health.updated_at < excluded.updated_at;
end $$;

-- 게시물: 멤버만 읽기, 쓴 사람만 수정·삭제
create or replace function public.chami_posts_pull(p_space text, p_device text, p_since timestamptz)
returns setof public.chami_posts
language sql stable security definer set search_path = public as $$
  select * from chami_posts
  where space = p_space and chami_is_member(p_space, p_device)
    and server_at > coalesce(p_since, 'epoch'::timestamptz)
  order by server_at;
$$;

create or replace function public.chami_posts_push(p_space text, p_device text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not chami_is_member(p_space, p_device) then raise exception 'not member'; end if;
  if jsonb_array_length(p_rows) > 200 then raise exception 'too many rows'; end if;
  insert into chami_posts (space, id, author, data, deleted, updated_at, server_at)
  select p_space, r->>'id', p_device, r->'data', coalesce((r->>'deleted')::boolean, false), (r->>'updated_at')::bigint, now()
  from jsonb_array_elements(p_rows) r
  on conflict (space, id) do update
    set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at, server_at = now()
    where chami_posts.author = p_device and chami_posts.updated_at < excluded.updated_at;
end $$;

-- 사진 창고(Worker)가 묻는 것: 이 기기가 멤버인지, 이 게시물을 쓴 사람인지
create or replace function public.chami_photo_access(p_space text, p_device text, p_post text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not chami_is_member(p_space, p_device) then 'none'
    when not exists (select 1 from chami_posts where space = p_space and id = p_post) then 'author'
    when exists (select 1 from chami_posts where space = p_space and id = p_post and author = p_device) then 'author'
    else 'member' end;
$$;

revoke all on function public.chami_is_member(text, text) from public;
do $$
declare f text;
begin
  foreach f in array array[
    'chami_register(text, text, text, boolean)', 'chami_members_of(text, text)', 'chami_kick(text, text, text)',
    'chami_health_pull(text, text, timestamptz)', 'chami_health_push(text, text, jsonb)',
    'chami_posts_pull(text, text, timestamptz)', 'chami_posts_push(text, text, jsonb)',
    'chami_photo_access(text, text, text)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;

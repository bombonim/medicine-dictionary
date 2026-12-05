-- 평호경현보미윤성: 가족 공유 (최대 4명)
-- 참이의 하루와 같은 Supabase 프로젝트의 SQL Editor에서 한 번 실행하세요. 여러 번 실행해도 괜찮아요.
-- 테이블 이름이 family_ 로 시작해서 참이의 하루(chami_) 기록과 섞이지 않아요.

-- 가족 멤버
create table if not exists public.family_members (
  space text not null,
  device text not null,
  name text not null,
  role text not null check (role in ('host', 'guest')),
  created_at timestamptz not null default now(),
  primary key (space, device)
);
alter table public.family_members enable row level security;

-- 오늘의 한마디(kind = 'word') · 가족이 정한 질문(kind = 'question') · 투표(kind = 'poll') · 한 표(kind = 'vote'): 쓴 사람만 수정
-- 생일·기념일(kind = 'event'): 누구나 수정
create table if not exists public.family_records (
  space text not null,
  id text not null,
  kind text not null,
  author text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at bigint not null,
  server_at timestamptz not null default now(),
  primary key (space, id)
);
alter table public.family_records enable row level security;
alter table public.family_records drop constraint if exists family_records_kind_check;
alter table public.family_records add constraint family_records_kind_check check (kind in ('word', 'event', 'question', 'poll', 'vote'));
create index if not exists family_records_pull on public.family_records (space, server_at);

-- 사진 게시물 (사진 파일은 Cloudflare R2, 여기엔 글·태그·사진 이름)
create table if not exists public.family_posts (
  space text not null,
  id text not null,
  author text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at bigint not null,
  server_at timestamptz not null default now(),
  primary key (space, id)
);
alter table public.family_posts enable row level security;
create index if not exists family_posts_pull on public.family_posts (space, server_at);

create or replace function public.family_is_member(p_space text, p_device text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_members where space = p_space and device = p_device);
$$;

-- 등록: 코드를 만든 기기는 호스트, 코드로 들어온 기기는 가족(모두 합쳐 최대 4명)
create or replace function public.family_register(p_space text, p_device text, p_name text, p_join boolean)
returns setof public.family_members
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if length(p_space) < 20 or length(p_device) < 16 then raise exception 'bad input'; end if;
  if length(coalesce(trim(p_name), '')) = 0 or length(p_name) > 20 then raise exception 'bad name'; end if;
  perform pg_advisory_xact_lock(hashtext('family:' || p_space));
  if exists (select 1 from family_members where space = p_space and device = p_device) then
    update family_members set name = trim(p_name) where space = p_space and device = p_device;
  else
    select count(*) into n from family_members where space = p_space;
    if n = 0 then
      -- 코드 입력으로는 호스트가 될 수 없음: 없는 코드
      if p_join then raise exception 'no such code'; end if;
      insert into family_members (space, device, name, role) values (p_space, p_device, trim(p_name), 'host');
    elsif not p_join then
      raise exception 'code taken';
    elsif n >= 4 then
      raise exception 'family full';
    else
      insert into family_members (space, device, name, role) values (p_space, p_device, trim(p_name), 'guest');
    end if;
  end if;
  return query select * from family_members where space = p_space order by created_at;
end $$;

create or replace function public.family_members_of(p_space text, p_device text)
returns setof public.family_members
language sql stable security definer set search_path = public as $$
  select * from family_members where space = p_space and family_is_member(p_space, p_device) order by created_at;
$$;

-- 호스트가 가족 한 명을 뺌
create or replace function public.family_kick(p_space text, p_device text, p_target text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from family_members where space = p_space and device = p_device and role = 'host') then raise exception 'not host'; end if;
  delete from family_members where space = p_space and device = p_target and role = 'guest';
end $$;

-- 한마디·질문·기념일
create or replace function public.family_records_pull(p_space text, p_device text, p_since timestamptz)
returns setof public.family_records
language sql stable security definer set search_path = public as $$
  select * from family_records
  where space = p_space and family_is_member(p_space, p_device)
    and server_at > coalesce(p_since, 'epoch'::timestamptz)
  order by server_at;
$$;

create or replace function public.family_records_push(p_space text, p_device text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not family_is_member(p_space, p_device) then raise exception 'not member'; end if;
  if jsonb_array_length(p_rows) > 500 then raise exception 'too many rows'; end if;
  insert into family_records (space, id, kind, author, data, deleted, updated_at, server_at)
  select p_space, r->>'id', r->>'kind', p_device, r->'data', coalesce((r->>'deleted')::boolean, false), (r->>'updated_at')::bigint, now()
  from jsonb_array_elements(p_rows) r
  where r->>'kind' in ('word', 'event', 'question', 'poll', 'vote')
  on conflict (space, id) do update
    set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at, server_at = now()
    where family_records.updated_at < excluded.updated_at
      and family_records.kind = excluded.kind
      and (family_records.kind = 'event' or family_records.author = p_device);
end $$;

-- 게시물: 멤버만 읽기, 쓴 사람만 수정·삭제
create or replace function public.family_posts_pull(p_space text, p_device text, p_since timestamptz)
returns setof public.family_posts
language sql stable security definer set search_path = public as $$
  select * from family_posts
  where space = p_space and family_is_member(p_space, p_device)
    and server_at > coalesce(p_since, 'epoch'::timestamptz)
  order by server_at;
$$;

create or replace function public.family_posts_push(p_space text, p_device text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not family_is_member(p_space, p_device) then raise exception 'not member'; end if;
  if jsonb_array_length(p_rows) > 200 then raise exception 'too many rows'; end if;
  insert into family_posts (space, id, author, data, deleted, updated_at, server_at)
  select p_space, r->>'id', p_device, r->'data', coalesce((r->>'deleted')::boolean, false), (r->>'updated_at')::bigint, now()
  from jsonb_array_elements(p_rows) r
  on conflict (space, id) do update
    set data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at, server_at = now()
    where family_posts.author = p_device and family_posts.updated_at < excluded.updated_at;
end $$;

-- 사진 창고(Worker)가 묻는 것: 이 기기가 멤버인지, 이 게시물을 쓴 사람인지
create or replace function public.family_photo_access(p_space text, p_device text, p_post text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not family_is_member(p_space, p_device) then 'none'
    when not exists (select 1 from family_posts where space = p_space and id = p_post) then 'author'
    when exists (select 1 from family_posts where space = p_space and id = p_post and author = p_device) then 'author'
    else 'member' end;
$$;

revoke all on function public.family_is_member(text, text) from public;
do $$
declare f text;
begin
  foreach f in array array[
    'family_register(text, text, text, boolean)', 'family_members_of(text, text)', 'family_kick(text, text, text)',
    'family_records_pull(text, text, timestamptz)', 'family_records_push(text, text, jsonb)',
    'family_posts_pull(text, text, timestamptz)', 'family_posts_push(text, text, jsonb)',
    'family_photo_access(text, text, text)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
end $$;

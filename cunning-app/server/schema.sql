-- Supabase 프로젝트 cunning-paper 에 적용된 구조 (앱 주인 한 명만 쓰는 백업 서버)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- 등록 코드의 해시와 주인 계정 (항상 한 줄)
create table private.owner (
  id boolean primary key default true check (id),
  code_hash text not null,
  user_id uuid references auth.users(id) on delete set null,
  signup_open_until timestamptz not null default '-infinity'
);

create function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from private.owner where user_id = (select auth.uid())) $$;
revoke all on function private.is_owner() from public, anon;
grant usage on schema private to authenticated, service_role, supabase_auth_admin;
grant execute on function private.is_owner() to authenticated;
grant select, update on private.owner to service_role;

-- 계정당 한 줄이라 최신 백업 1개만 남는다. 한 줄 교체는 전부 되거나 전혀 안 된다.
create table public.backups (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  device_id text not null,
  item_count integer not null,
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.backups enable row level security;
revoke all on public.backups from anon, authenticated;
grant select, insert, update on public.backups to authenticated;
create policy "owner reads" on public.backups for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_owner()));
create policy "owner inserts" on public.backups for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_owner()));
create policy "owner updates" on public.backups for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_owner()))
  with check (user_id = (select auth.uid()) and (select private.is_owner()));

create function private.stamp_backup() returns trigger
language plpgsql set search_path = '' as
$$ begin new.created_at := now(); return new; end $$;
create trigger stamp_backup before insert or update on public.backups
  for each row execute function private.stamp_backup();

-- 등록 함수(owner-setup)만 호출한다
create function public.owner_for_code(p_hash text) returns table (valid boolean, user_id uuid)
language sql stable security definer set search_path = '' as
$$ select o.code_hash = p_hash, case when o.code_hash = p_hash then o.user_id end from private.owner o $$;
create function public.set_owner(p_hash text, p_user uuid) returns void
language sql security definer set search_path = '' as
$$ update private.owner set user_id = p_user where code_hash = p_hash $$;
create function public.open_signup(p_hash text) returns void
language sql security definer set search_path = '' as
$$ update private.owner set signup_open_until = now() + interval '30 seconds' where code_hash = p_hash and user_id is null $$;
revoke all on function public.owner_for_code(text), public.set_owner(text, uuid), public.open_signup(text)
  from public, anon, authenticated;
grant execute on function public.owner_for_code(text), public.set_owner(text, uuid), public.open_signup(text)
  to service_role;

-- 등록 코드를 확인한 함수가 잠깐 열어줄 때만 계정이 만들어진다
create function private.guard_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.owner where signup_open_until > now()) then
    raise exception 'signup is closed';
  end if;
  return new;
end $$;
revoke all on function private.guard_signup() from public, anon, authenticated;
grant execute on function private.guard_signup() to supabase_auth_admin;
create trigger guard_signup before insert on auth.users
  for each row execute function private.guard_signup();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 10485760, array['image/jpeg']);
create policy "owner photos select" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_owner()));
create policy "owner photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_owner()));
create policy "owner photos update" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_owner()));
create policy "owner photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_owner()));

-- 마지막으로 등록 코드의 SHA-256 해시를 넣는다 (코드는 대문자·숫자만 남긴 값):
-- insert into private.owner (code_hash) values ('...');

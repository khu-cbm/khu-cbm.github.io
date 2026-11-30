-- =====================================================================
--  임상운동역학연구실 홈페이지 — Supabase 초기 설정
--  Supabase 대시보드 → SQL Editor → New query → 이 파일 전체 붙여넣기 → Run
--
--  ★ 아래 admin_email 이 관리자 이메일입니다 (다른 Supabase 프로젝트에 쓸 때는 바꾸세요).
--    이 이메일로 가입한 계정은 승인 없이 바로 관리자가 됩니다.
-- =====================================================================

-- 0. 설정 ------------------------------------------------------------
create table if not exists public.settings (
  key   text primary key,
  value text
);
alter table public.settings enable row level security;   -- 정책 없음 = 외부에서 읽기/쓰기 불가

insert into public.settings (key, value)
values ('admin_email', 'qkrwngh10@khu.ac.kr')
on conflict (key) do update set value = excluded.value;


-- 1. 계정 (가입 신청 → 관리자 승인) -----------------------------------
create table if not exists public.accounts (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  display_name text not null default '',
  requested_position text not null default '',
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  is_admin     boolean not null default false,
  must_change_password boolean not null default false,
  created_at   timestamptz not null default now()
);
alter table public.accounts enable row level security;
alter table public.accounts add column if not exists must_change_password boolean not null default false;


-- 2. 구성원 ----------------------------------------------------------
create table if not exists public.members (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid unique references auth.users(id) on delete set null,
  slug             text unique not null default ('m-' || substr(md5(random()::text), 1, 8)),
  name             text not null,
  name_en          text not null default '',
  position         text not null default '석사과정',
  email            text not null default '',
  research         text not null default '',
  bio              text not null default '',
  photo_url        text not null default '',
  orcid            text not null default '',
  semantic_scholar text not null default '',
  scholar_url      text not null default '',
  homepage         text not null default '',
  joined           text not null default '',
  degree           text not null default '',
  grad_year        text not null default '',
  thesis           text not null default '',
  current_position text not null default '',
  pub_from         int,
  pub_until        int,
  sort_order       int not null default 100,
  visible          boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table public.members enable row level security;


-- 3. 갤러리 ----------------------------------------------------------
create table if not exists public.gallery (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  date        date not null default current_date,
  description text not null default '',
  images      text[] not null default '{}',
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
alter table public.gallery enable row level security;


-- 4. 장비 ------------------------------------------------------------
create table if not exists public.equipment (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  category    text not null default '기타',
  model       text not null default '',
  maker       text not null default '',
  quantity    text not null default '',
  status      text not null default '사용 가능'
              check (status in ('사용 가능', '대여 중', '점검·수리 중', '사용 중지')),
  year        text not null default '',
  description text not null default '',
  link        text not null default '',
  photo_url   text not null default '',
  updated_by  uuid references auth.users(id) on delete set null default auth.uid(),
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
alter table public.equipment enable row level security;


-- 5. 논문 ------------------------------------------------------------
create table if not exists public.publications (
  id          uuid primary key default gen_random_uuid(),
  key         text unique not null default '',
  title       text not null,
  authors     text not null default '',
  venue       text not null default '',
  year        int,
  doi         text not null default '',
  url         text not null default '',
  member_ids  uuid[] not null default '{}',
  source      text not null default 'manual' check (source in ('manual', 'auto')),
  hidden      boolean not null default false,
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.publications enable row level security;


-- 6. 권한 확인 함수 ----------------------------------------------------
create or replace function public.is_approved() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.accounts where user_id = auth.uid() and status = 'approved');
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.accounts where user_id = auth.uid() and status = 'approved' and is_admin);
$$;

create or replace function public.is_service() returns boolean
language sql stable as $$
  select coalesce(auth.role(), '') = 'service_role';
$$;


-- 7. 트리거 ----------------------------------------------------------
-- 7-1. 가입하면 계정 행 생성 (관리자 이메일이면 바로 승인 + 관리자)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  admin_email text;
  is_boot boolean;
begin
  select value into admin_email from public.settings where key = 'admin_email';
  is_boot := lower(new.email) = lower(coalesce(admin_email, ''));
  insert into public.accounts (user_id, email, display_name, requested_position, status, is_admin)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data ->> 'name', ''),
          coalesce(new.raw_user_meta_data ->> 'position', ''),
          case when is_boot then 'approved' else 'pending' end,
          is_boot)
  on conflict (user_id) do nothing;
  if is_boot then
    perform public.ensure_member(new.id);
  end if;
  return new;
end $$;

-- 승인된 계정에 구성원 카드가 없으면 만들어 줍니다
create or replace function public.ensure_member(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.accounts;
begin
  select * into a from public.accounts where user_id = uid;
  if a.user_id is null or exists (select 1 from public.members where user_id = uid) then
    return;
  end if;
  perform set_config('lab.bypass', 'on', true);   -- 아래 insert 는 보호 트리거를 건너뜀
  insert into public.members (user_id, name, position, email)
  values (uid,
          coalesce(nullif(a.display_name, ''), split_part(a.email, '@', 1)),
          coalesce(nullif(a.requested_position, ''), '석사과정'),
          a.email);
  perform set_config('lab.bypass', 'off', true);
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 7-2. 계정 변경 보호: 관리자만 바꿀 수 있고, 마지막 관리자는 해제 불가
create or replace function public.accounts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('lab.bypass', true), 'off') = 'on' then
    return new;
  end if;
  if not public.is_service() then
    if not public.is_admin() then
      raise exception '관리자만 계정을 변경할 수 있습니다.';
    end if;
    new.user_id := old.user_id;
    new.email := old.email;
    if old.is_admin and old.status = 'approved'
       and (not new.is_admin or new.status <> 'approved')
       and (select count(*) from public.accounts where is_admin and status = 'approved') <= 1 then
      raise exception '마지막 관리자는 해제할 수 없습니다. 다른 관리자를 먼저 지정하세요.';
    end if;
  end if;
  if new.is_admin and new.status <> 'approved' then
    new.is_admin := false;
  end if;
  return new;
end $$;

create or replace function public.accounts_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    perform public.ensure_member(new.user_id);
  end if;
  return new;
end $$;

drop trigger if exists accounts_guard on public.accounts;
create trigger accounts_guard before update on public.accounts
  for each row execute function public.accounts_guard();
drop trigger if exists accounts_after on public.accounts;
create trigger accounts_after after update on public.accounts
  for each row execute function public.accounts_after();

-- 7-3. 구성원: 일반 사용자는 연결 계정·주소(slug)·공개 여부·정렬을 못 바꿈
create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and not public.is_service()
     and coalesce(current_setting('lab.bypass', true), 'off') <> 'on' then
    if tg_op = 'UPDATE' then
      new.user_id := old.user_id;
      new.slug := old.slug;
      new.visible := old.visible;
      new.sort_order := old.sort_order;
    else
      new.user_id := auth.uid();
      new.visible := true;
      new.sort_order := 100;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before insert or update on public.members
  for each row execute function public.members_guard();

-- 7-4. 장비: 수정자·시각 기록
create or replace function public.equipment_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists equipment_touch on public.equipment;
create trigger equipment_touch before insert or update on public.equipment
  for each row execute function public.equipment_touch();

-- 7-5. 논문: 중복 확인용 key 자동 계산, 일반 사용자는 숨김/출처 변경 불가
create or replace function public.publications_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.doi := lower(trim(regexp_replace(coalesce(new.doi, ''), '^https?://(dx\.)?doi\.org/', '', 'i')));
  new.key := case when new.doi <> '' then 'doi:' || new.doi
                  else 't:' || regexp_replace(lower(new.title), '[^0-9a-z가-힣]', '', 'g') end;
  if not public.is_admin() and not public.is_service() then
    if tg_op = 'UPDATE' then
      new.hidden := old.hidden;
      new.source := old.source;
      new.created_by := old.created_by;
    else
      new.hidden := false;
      new.source := 'manual';
      new.created_by := auth.uid();
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists publications_guard on public.publications;
create trigger publications_guard before insert or update on public.publications
  for each row execute function public.publications_guard();


-- 7-6. 관리자 비밀번호 초기화 (메일 없이 즉시)
--  관리자가 누르면 임시 비밀번호를 만들어 한 번만 보여 줍니다.
--  본인은 그 비밀번호로 로그인한 뒤 바로 새 비밀번호를 정하게 됩니다. (누구도 본인 비밀번호는 볼 수 없음)
create extension if not exists pgcrypto with schema extensions;

create or replace function public.admin_reset_password(target uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  chars text := 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  temp  text := '';
  i     int;
begin
  if not public.is_admin() then
    raise exception '관리자만 비밀번호를 초기화할 수 있습니다.';
  end if;
  if not exists (select 1 from auth.users where id = target) then
    raise exception '계정을 찾을 수 없습니다.';
  end if;
  for i in 1..10 loop
    temp := temp || substr(chars, 1 + (get_byte(gen_random_bytes(1), 0) % length(chars)), 1);
  end loop;
  update auth.users
     set encrypted_password = crypt(temp, gen_salt('bf')),
         updated_at = now()
   where id = target;
  -- 기존 로그인 세션 끊기 (있으면)
  begin
    execute 'delete from auth.sessions where user_id = $1' using target;
  exception when others then null;
  end;
  perform set_config('lab.bypass', 'on', true);
  update public.accounts set must_change_password = true where user_id = target;
  perform set_config('lab.bypass', 'off', true);
  return temp;
end $$;

-- 본인이 새 비밀번호로 바꾼 뒤 호출 → '비밀번호 변경 필요' 표시 해제
create or replace function public.clear_password_flag() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('lab.bypass', 'on', true);
  update public.accounts set must_change_password = false where user_id = auth.uid();
  perform set_config('lab.bypass', 'off', true);
end $$;

revoke all on function public.admin_reset_password(uuid) from public, anon;
grant execute on function public.admin_reset_password(uuid) to authenticated;
revoke all on function public.clear_password_flag() from public, anon;
grant execute on function public.clear_password_flag() to authenticated;


-- 7-7. 입력값 검사 (주소는 https:// 만, 글자 수 제한) — 화면을 거치지 않은 요청도 막습니다
create or replace function public.all_https(arr text[]) returns boolean
language sql immutable as $$
  select coalesce(bool_and(u ~ '^https://'), true) from unnest(arr) as u;
$$;
create or replace function public.ok_url(u text) returns boolean
language sql immutable as $$ select u = '' or u ~ '^https?://[^\s<>"]+$'; $$;
create or replace function public.ok_img(u text) returns boolean
language sql immutable as $$ select u = '' or u ~ '^https://[^\s<>"]+$'; $$;

alter table public.members drop constraint if exists members_checks;
alter table public.members add constraint members_checks check (
  public.ok_img(photo_url) and public.ok_url(scholar_url) and public.ok_url(homepage)
  and char_length(name) between 1 and 60 and char_length(name_en) <= 80
  and char_length(bio) <= 2000 and char_length(research) <= 300 and char_length(thesis) <= 300
  and char_length(current_position) <= 200 and char_length(email) <= 200);
alter table public.gallery drop constraint if exists gallery_checks;
alter table public.gallery add constraint gallery_checks check (
  public.all_https(images) and cardinality(images) <= 30
  and char_length(title) between 1 and 200 and char_length(description) <= 3000);
alter table public.equipment drop constraint if exists equipment_checks;
alter table public.equipment add constraint equipment_checks check (
  public.ok_img(photo_url) and public.ok_url(link)
  and char_length(name) between 1 and 200 and char_length(description) <= 3000);
alter table public.publications drop constraint if exists publications_checks;
alter table public.publications add constraint publications_checks check (
  public.ok_url(url) and char_length(title) between 1 and 500
  and char_length(authors) <= 3000 and char_length(venue) <= 300);


-- 8. 접근 정책 (RLS) ---------------------------------------------------
-- 계정
drop policy if exists accounts_select on public.accounts;
create policy accounts_select on public.accounts for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists accounts_update on public.accounts;
create policy accounts_update on public.accounts for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- 구성원
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to anon, authenticated
  using (visible or public.is_admin() or user_id = auth.uid());
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated
  with check (public.is_admin() or (public.is_approved() and user_id = auth.uid()));
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using (public.is_admin() or (public.is_approved() and user_id = auth.uid()))
  with check (public.is_admin() or (public.is_approved() and user_id = auth.uid()));
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete to authenticated
  using (public.is_admin());

-- 갤러리
drop policy if exists gallery_select on public.gallery;
create policy gallery_select on public.gallery for select to anon, authenticated using (true);
drop policy if exists gallery_insert on public.gallery;
create policy gallery_insert on public.gallery for insert to authenticated
  with check (public.is_approved() and created_by = auth.uid());
drop policy if exists gallery_update on public.gallery;
create policy gallery_update on public.gallery for update to authenticated
  using (public.is_admin() or (public.is_approved() and created_by = auth.uid()));
drop policy if exists gallery_delete on public.gallery;
create policy gallery_delete on public.gallery for delete to authenticated
  using (public.is_admin() or (public.is_approved() and created_by = auth.uid()));

-- 장비 (승인된 구성원 누구나 등록·수정, 삭제는 관리자)
drop policy if exists equipment_select on public.equipment;
create policy equipment_select on public.equipment for select to anon, authenticated using (true);
drop policy if exists equipment_insert on public.equipment;
create policy equipment_insert on public.equipment for insert to authenticated
  with check (public.is_approved());
drop policy if exists equipment_update on public.equipment;
create policy equipment_update on public.equipment for update to authenticated
  using (public.is_approved()) with check (public.is_approved());
drop policy if exists equipment_delete on public.equipment;
create policy equipment_delete on public.equipment for delete to authenticated
  using (public.is_admin());

-- 논문
drop policy if exists publications_select on public.publications;
create policy publications_select on public.publications for select to anon, authenticated
  using (not hidden or public.is_admin());
drop policy if exists publications_insert on public.publications;
create policy publications_insert on public.publications for insert to authenticated
  with check (public.is_approved());
drop policy if exists publications_update on public.publications;
create policy publications_update on public.publications for update to authenticated
  using (public.is_admin() or (public.is_approved() and created_by = auth.uid()));
drop policy if exists publications_delete on public.publications;
create policy publications_delete on public.publications for delete to authenticated
  using (public.is_admin() or (public.is_approved() and created_by = auth.uid() and source = 'manual'));


-- 9. 사진 저장소 ------------------------------------------------------
-- 공개 읽기, 사진만(JPG/PNG/WebP), 한 장 최대 5MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists media_read on storage.objects;
create policy media_read on storage.objects for select
  using (bucket_id = 'media');
drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.is_approved()
              and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists media_update on storage.objects;
create policy media_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and public.is_approved()
         and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists media_delete on storage.objects;
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));


-- 10. 데이터 API 접근 권한 ---------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.members, public.gallery, public.equipment, public.publications to anon, authenticated;
grant insert, update, delete on public.members, public.gallery, public.equipment, public.publications to authenticated;
grant select, update on public.accounts to authenticated;
grant execute on function public.is_admin(), public.is_approved(), public.is_service() to anon, authenticated;
grant all on all tables in schema public to service_role;

-- 끝. 이제 홈페이지에서 관리자 이메일로 회원가입하세요.
-- 002: 학력 칸 + 연구실 소개 페이지 (setup.sql 실행 후 한 번 실행. 여러 번 실행해도 안전)
alter table public.members add column if not exists education text not null default '';
alter table public.members drop constraint if exists members_checks;
alter table public.members add constraint members_checks check (
  public.ok_img(photo_url) and public.ok_url(scholar_url) and public.ok_url(homepage)
  and char_length(name) between 1 and 60 and char_length(name_en) <= 80
  and char_length(bio) <= 2000 and char_length(research) <= 300 and char_length(thesis) <= 300
  and char_length(current_position) <= 200 and char_length(email) <= 200 and char_length(education) <= 1000);

create table if not exists public.site_pages (
  key        text primary key check (key ~ '^[a-z_]{1,40}$'),
  title      text not null default '' check (char_length(title) <= 100),
  body       text not null default '' check (char_length(body) <= 20000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.site_pages enable row level security;

create or replace function public.site_pages_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists site_pages_touch on public.site_pages;
create trigger site_pages_touch before insert or update on public.site_pages
  for each row execute function public.site_pages_touch();

drop policy if exists site_pages_select on public.site_pages;
create policy site_pages_select on public.site_pages for select to anon, authenticated using (true);
drop policy if exists site_pages_insert on public.site_pages;
create policy site_pages_insert on public.site_pages for insert to authenticated with check (public.is_admin());
drop policy if exists site_pages_update on public.site_pages;
create policy site_pages_update on public.site_pages for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.site_pages to anon, authenticated;
grant insert, update on public.site_pages to authenticated;
grant all on public.site_pages to service_role;

-- 기본 내용 (관리자가 홈페이지에서 수정)
insert into public.site_pages (key, title, body) values
('about_intro', '연구실 소개', '임상운동역학연구실(Clinical Biomechanics Lab)은 경희대학교 체육학과 소속 연구실로, 사람의 움직임을 역학적으로 분석해 임상과 일상의 문제를 해결하는 연구를 합니다.

보행, 일상 동작, 스포츠 동작에서 나타나는 운동학·운동역학적 특성을 정량적으로 측정하고, 이를 낙상·부상 예방, 재활, 수행력 향상에 활용합니다.

## 연구 방법
- 광학식 모션캡처와 지면반력 측정을 이용한 3차원 동작 분석
- IMU 등 웨어러블 센서를 이용한 실생활 환경의 보행·동작 측정
- 근전도(EMG)를 이용한 근활성 분석
- 머신러닝·딥러닝을 활용한 동작 데이터 분석'),
('about_research', '연구 분야', '## 보행 분석과 낙상 예방
보행 특성과 지면 환경에 따른 변화를 분석하고, 낙상·미끄러짐 위험을 평가합니다.

## 임상 바이오메카닉스
근골격계 통증·질환이 있는 사람의 움직임을 분석하고, 재활과 운동 중재의 효과를 평가합니다.

## 스포츠 바이오메카닉스
스포츠 동작의 운동학·운동역학 분석을 통해 부상 예방과 수행력 향상 방안을 연구합니다.

## 웨어러블 & AI
웨어러블 센서 데이터와 인공지능을 결합해 실험실 밖에서도 쓸 수 있는 동작 평가 기술을 개발합니다.'),
('about_pi', '책임교수', ''),
('about_join', '함께할 연구원 모집', '임상운동역학연구실은 사람의 움직임에 관심 있는 석사·박사과정생과 학부연구생을 모집합니다.

관심 있는 분은 연구실 이메일로 간단한 자기소개와 관심 연구 분야를 보내 주세요.')
on conflict (key) do nothing;
-- 003: 갤러리 → 소식 (분류·상단 고정). 여러 번 실행해도 안전
alter table public.gallery add column if not exists category text not null default '행사';
alter table public.gallery add column if not exists pinned boolean not null default false;
alter table public.gallery drop constraint if exists gallery_category_check;
alter table public.gallery add constraint gallery_category_check
  check (category in ('공지', '논문', '수상', '학회·발표', '행사', '기타'));
alter table public.gallery drop constraint if exists gallery_checks;
alter table public.gallery add constraint gallery_checks check (
  public.all_https(images) and cardinality(images) <= 30
  and char_length(title) between 1 and 200 and char_length(description) <= 5000);

-- 공지·상단 고정은 관리자만, 작성자는 바뀌지 않음
create or replace function public.gallery_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and not public.is_service() then
    if new.category = '공지' or new.pinned then
      raise exception '공지와 상단 고정은 관리자만 쓸 수 있습니다.';
    end if;
    if tg_op = 'UPDATE' then
      new.created_by := old.created_by;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists gallery_guard on public.gallery;
create trigger gallery_guard before insert or update on public.gallery
  for each row execute function public.gallery_guard();
-- 004: 논문 종류 (저널 / 학회 발표). 여러 번 실행해도 안전
alter table public.publications add column if not exists pub_type text not null default 'journal';
alter table public.publications drop constraint if exists publications_pub_type_check;
alter table public.publications add constraint publications_pub_type_check check (pub_type in ('journal', 'conference'));
-- 005: 소식은 승인된 구성원 누구나 모든 분류(공지 포함)로 작성. 맨 위 고정만 관리자
create or replace function public.gallery_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and not public.is_service() then
    if new.pinned and (tg_op = 'INSERT' or not old.pinned) then
      raise exception '맨 위 고정은 관리자만 할 수 있습니다.';
    end if;
    if tg_op = 'UPDATE' then
      new.created_by := old.created_by;
      new.pinned := old.pinned;
    end if;
  end if;
  return new;
end $$;
-- 006: 소식에 영상 (직접 업로드한 짧은 영상 + YouTube 링크)
alter table public.gallery add column if not exists videos text[] not null default '{}';
alter table public.gallery add column if not exists youtube text[] not null default '{}';
create or replace function public.all_youtube(arr text[]) returns boolean
language sql immutable as $$
  select coalesce(bool_and(u ~ '^https://(www\.)?(youtube\.com/(watch\?v=|shorts/|embed/)|youtu\.be/)[A-Za-z0-9_-]{6,}'), true) from unnest(arr) as u;
$$;
alter table public.gallery drop constraint if exists gallery_media_checks;
alter table public.gallery add constraint gallery_media_checks check (
  public.all_https(videos) and cardinality(videos) <= 5 and public.all_youtube(youtube) and cardinality(youtube) <= 5);

-- 저장소: 사진 + 영상(mp4/webm/mov), 파일당 최대 50MB (무료 플랜 상한)
update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']
 where id = 'media';
-- 007: 학회 발표 정보 (발표일·발표 형식·장소)
alter table public.publications add column if not exists event_date date;
alter table public.publications add column if not exists presentation text not null default '';
alter table public.publications add column if not exists location text not null default '';
alter table public.publications drop constraint if exists publications_presentation_check;
alter table public.publications add constraint publications_presentation_check
  check (presentation in ('', '구두', '포스터', '초청', '기타') and char_length(location) <= 200);
-- 008: 학위논문 종류 추가 + 발표 형식 영문 표기(Oral/Poster/Invited/Other)
alter table public.publications add column if not exists degree text not null default '';

alter table public.publications drop constraint if exists publications_pub_type_check;
alter table public.publications add constraint publications_pub_type_check
  check (pub_type in ('journal', 'conference', 'thesis'));

alter table public.publications drop constraint if exists publications_presentation_check;
update public.publications set presentation = case presentation
  when '구두' then 'Oral' when '포스터' then 'Poster' when '초청' then 'Invited' when '기타' then 'Other' else presentation end;
alter table public.publications add constraint publications_presentation_check
  check (presentation in ('', 'Oral', 'Poster', 'Invited', 'Other') and char_length(location) <= 200);

alter table public.publications drop constraint if exists publications_degree_check;
alter table public.publications add constraint publications_degree_check check (degree in ('', 'master', 'doctoral'));
-- 009: 회원가입 때 영문 이름(이름·성)을 받아 구성원 카드에 넣기
alter table public.accounts add column if not exists name_en text not null default '';
alter table public.accounts drop constraint if exists accounts_name_en_check;
alter table public.accounts add constraint accounts_name_en_check check (char_length(name_en) <= 80);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  admin_email text;
  is_boot boolean;
begin
  select value into admin_email from public.settings where key = 'admin_email';
  is_boot := lower(new.email) = lower(coalesce(admin_email, ''));
  insert into public.accounts (user_id, email, display_name, name_en, requested_position, status, is_admin)
  values (new.id, new.email,
          left(coalesce(new.raw_user_meta_data ->> 'name', ''), 50),
          left(regexp_replace(coalesce(new.raw_user_meta_data ->> 'name_en', ''), '[^A-Za-z .''-]', '', 'g'), 80),
          left(coalesce(new.raw_user_meta_data ->> 'position', ''), 30),
          case when is_boot then 'approved' else 'pending' end,
          is_boot)
  on conflict (user_id) do nothing;
  if is_boot then
    perform public.ensure_member(new.id);
  end if;
  return new;
end $$;

create or replace function public.ensure_member(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a public.accounts;
begin
  select * into a from public.accounts where user_id = uid;
  if a.user_id is null or exists (select 1 from public.members where user_id = uid) then
    return;
  end if;
  perform set_config('lab.bypass', 'on', true);   -- 아래 insert 는 보호 트리거를 건너뜀
  insert into public.members (user_id, name, name_en, position, email)
  values (uid,
          coalesce(nullif(a.display_name, ''), split_part(a.email, '@', 1)),
          coalesce(a.name_en, ''),
          coalesce(nullif(a.requested_position, ''), '석사과정'),
          a.email);
  perform set_config('lab.bypass', 'off', true);
end $$;
-- 010: 특허 (출원/등록)
alter table public.publications add column if not exists patent_no text not null default '';
alter table public.publications add column if not exists patent_status text not null default '';
alter table public.publications drop constraint if exists publications_pub_type_check;
alter table public.publications add constraint publications_pub_type_check
  check (pub_type in ('journal', 'conference', 'thesis', 'patent'));
alter table public.publications drop constraint if exists publications_patent_check;
alter table public.publications add constraint publications_patent_check
  check (patent_status in ('', 'Filed', 'Registered') and char_length(patent_no) <= 60);
-- 소식 분류에 '영상' 추가
alter table public.gallery drop constraint if exists gallery_category_check;
alter table public.gallery add constraint gallery_category_check
  check (category in ('공지', '논문', '수상', '학회·발표', '행사', '영상', '기타'));
-- 011: 영어 화면용 칸 (소개 페이지 글·연락처 영문 주소)
alter table public.site_pages add column if not exists title_en text not null default '' check (char_length(title_en) <= 100);
alter table public.site_pages add column if not exists body_en  text not null default '' check (char_length(body_en) <= 20000);
-- 012: 자동 번역(영어 화면용). 번역문은 Edge Function(translate)이 서비스 키로 채웁니다.
alter table public.gallery      add column if not exists title_en text not null default '';
alter table public.gallery      add column if not exists description_en text not null default '';
alter table public.gallery      add column if not exists tr_hash text;
alter table public.members      add column if not exists education_en text not null default '';
alter table public.members      add column if not exists bio_en text not null default '';
alter table public.members      add column if not exists current_position_en text not null default '';
alter table public.members      add column if not exists thesis_en text not null default '';
alter table public.members      add column if not exists tr_hash text;
alter table public.publications add column if not exists title_en text not null default '';
alter table public.publications add column if not exists venue_en text not null default '';
alter table public.publications add column if not exists tr_hash text;
alter table public.site_pages   add column if not exists tr_hash text;

-- 013. OpenAlex: ORCID가 없어도 영문 이름·소속으로 논문 수집
--   openalex            : 연결된 OpenAlex 저자 ID (예: A5012345678)
--   openalex_candidates : 매주 자동 업데이트가 찾아 둔 후보 (자동 업데이트만 씀)
--   openalex_rejected   : "아님"으로 뺀 후보 ID (다시 후보로 안 나옴)
alter table public.members add column if not exists openalex text not null default '';
alter table public.members add column if not exists openalex_candidates jsonb not null default '[]'::jsonb;
alter table public.members add column if not exists openalex_rejected text[] not null default '{}';

create or replace function public.members_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and not public.is_service()
     and coalesce(current_setting('lab.bypass', true), 'off') <> 'on' then
    if tg_op = 'UPDATE' then
      new.user_id := old.user_id;
      new.slug := old.slug;
      new.visible := old.visible;
      new.sort_order := old.sort_order;
      new.openalex_candidates := old.openalex_candidates;
    else
      new.user_id := auth.uid();
      new.visible := true;
      new.sort_order := 100;
      new.openalex_candidates := '[]'::jsonb;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

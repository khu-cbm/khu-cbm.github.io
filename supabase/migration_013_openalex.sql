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

-- =====================================================================
-- 0041 — свои группы тегов (владелец 22.12.2026, «Настройки → Торговля», часть 2).
--  Кроме сетапов, ошибок и эмоций человек заводит свои группы: «Таймфрейм» (1ч, 4ч), «Сессия» (Азия, Лондон), «Стратегия»…
--  * tag_groups — группы (до 10 у человека), group_tags — теги внутри групп (до 300 у человека, до 50 символов),
--    trade_group_tags — какие теги у сделки (как trade_mistakes: сделка и тег — только свои, составные внешние ключи);
--  * удалил группу — удалились её теги и отметки на сделках; удалил сделку / аккаунт — каскадом;
--  * свои строки видит и меняет только хозяин (RLS) + 2FA (restrictive *_mfa). Работает на любом тарифе.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз.
-- =====================================================================

create table public.tag_groups (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  archived   boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, name),
  unique (id, user_id)
);

create table public.group_tags (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  group_id   uuid not null,
  name       text not null check (char_length(btrim(name)) between 1 and 50),
  archived   boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (group_id, name),
  unique (id, user_id),
  foreign key (group_id, user_id) references public.tag_groups (id, user_id) on delete cascade
);
create index group_tags_user_idx on public.group_tags (user_id, group_id);

create table public.trade_group_tags (
  trade_id uuid not null,
  tag_id   uuid not null,
  user_id  uuid not null default auth.uid(),
  primary key (trade_id, tag_id),
  foreign key (trade_id, user_id) references public.trades (id, user_id)     on delete cascade,
  foreign key (tag_id, user_id)   references public.group_tags (id, user_id) on delete cascade
);
create index trade_group_tags_tag_user_idx   on public.trade_group_tags (tag_id, user_id);
create index trade_group_tags_trade_user_idx on public.trade_group_tags (trade_id, user_id);
create index trade_group_tags_user_idx       on public.trade_group_tags (user_id);

alter table public.tag_groups       enable row level security;
alter table public.group_tags       enable row level security;
alter table public.trade_group_tags enable row level security;

create policy tag_groups_own on public.tag_groups
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy group_tags_own on public.group_tags
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy trade_group_tags_own on public.trade_group_tags
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy tag_groups_mfa       on public.tag_groups       as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
create policy group_tags_mfa       on public.group_tags       as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));
create policy trade_group_tags_mfa on public.trade_group_tags as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

grant select, insert, update, delete on public.tag_groups, public.group_tags, public.trade_group_tags to authenticated;
revoke all on public.tag_groups, public.group_tags, public.trade_group_tags from anon;

-- Потолки (та же функция, что у сетапов и тегов ошибок, 0004): групп — 10, тегов в группах — 300
create trigger tag_groups_cap before insert on public.tag_groups for each row execute function public.enforce_user_row_cap(10);
create trigger group_tags_cap before insert on public.group_tags for each row execute function public.enforce_user_row_cap(300);

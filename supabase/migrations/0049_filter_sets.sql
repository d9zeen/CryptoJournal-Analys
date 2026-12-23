-- =====================================================================
-- 0049 — наборы фильтров списка сделок (владелец 23.12.2026: «текущие фильтры и сортировку сохранить под своим названием
--  („Шорты SOL в минус“) и потом включать одной кнопкой»).
--  * filter_sets — название и строка адреса списка (side=short&result=loss&q=SOL&sort=pnl): фильтры и сортировка уже живут в адресе,
--    сайт разбирает её так же, как ссылку (features/trades/filters.ts), лишнее и незнакомое пропускает;
--  * до 30 наборов у человека, названия не повторяются; удалил аккаунт — каскадом;
--  * свои строки видит и меняет только хозяин (RLS) + 2FA (restrictive *_mfa). Работает на любом тарифе.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз.
-- =====================================================================

create table public.filter_sets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  query      text not null check (char_length(query) between 1 and 600),
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

alter table public.filter_sets enable row level security;

create policy filter_sets_own on public.filter_sets
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy filter_sets_mfa on public.filter_sets
  as restrictive for all to authenticated using ((select public.mfa_ok())) with check ((select public.mfa_ok()));

grant select, insert, update, delete on public.filter_sets to authenticated;
revoke all on public.filter_sets from anon;

-- Потолок (та же функция, что у сетапов и своих групп тегов, 0004)
create trigger filter_sets_cap before insert on public.filter_sets for each row execute function public.enforce_user_row_cap(30);

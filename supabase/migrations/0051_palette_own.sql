-- =====================================================================
-- 0051 — цвета плюса и минуса: три пары в тон темам и своя пара (владелец 26.12.2026: «дать тоже возможность сделать свою»,
--  «должно сходиться с темами, которые уже есть на сайте»).
--  * profiles.palette — ещё три готовые пары (green_grey, tone_grey, quiet) и 'own' — своя;
--  * profiles.palette_own — краски своей пары: «оттенок-насыщенность-ползунок» плюса и минуса, например 155-80-50:20-80-50
--    (сами цвета считает сайт, src/lib/customTheme.ts). Остаётся, даже если потом выбрать готовую пару;
--  * тариф: новые и своя — Pro / Pro Plus, как и прежние платные. Триггер 0015 (enforce_palette_plan) пропускает на Basic
--    только classic, teal_salmon и sky_coral — менять его не нужно.
--
-- Как применить: Supabase → SQL Editor → New query → вставить весь файл → Run. Один раз.
-- =====================================================================

alter table public.profiles
  add column palette_own text
  check (palette_own ~ '^\d{1,3}-\d{1,3}-\d{1,3}:\d{1,3}-\d{1,3}-\d{1,3}$');

alter table public.profiles drop constraint profiles_palette_check;
alter table public.profiles add constraint profiles_palette_check check (palette in (
  'classic', 'cyan_wine', 'teal_salmon', 'sky_coral', 'gold_indigo', 'emerald_ruby', 'aqua_tangerine', 'sage_terracotta',
  'green_grey', 'tone_grey', 'quiet', 'own'
));
-- «своя» без красок — нечего показывать
alter table public.profiles add constraint profiles_palette_own_set check (palette <> 'own' or palette_own is not null);

grant update (palette_own) on public.profiles to authenticated;
